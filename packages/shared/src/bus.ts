// RabbitMQ: one topic exchange, one durable queue per consumer, delayed retries
// and a dead-letter queue.
//
// Every process declares the WHOLE topology when it connects. Otherwise an event
// published before its consumer had ever started would have no queue and be lost.
import amqp, { type ConfirmChannel, type ConsumeMessage } from 'amqplib';
import { envelopeSchema, type Envelope } from './events';
import { log } from './logger';
import { withTrace } from './trace';

const EXCHANGE = 'events';
const ATTEMPT_HEADER = 'x-attempt';

export interface QueueDef {
  name: string;
  /** Event types routed to this queue. */
  bindings: string[];
  /** Back-off before each retry. After the last one the message is dead-lettered. */
  retryDelaysMs: number[];
}

export const deadLetterQueue = (queue: string) => `${queue}.dlq`;
const retryQueue = (queue: string, delayMs: number) => `${queue}.retry.${delayMs}ms`;

export interface Bus {
  /** Resolves only once the broker has confirmed it holds every message. */
  publish(events: Envelope[]): Promise<void>;
  consume(queue: QueueDef, prefetch: number, handler: (event: Envelope) => Promise<void>): Promise<void>;
  close(): Promise<void>;
}

export interface BusOptions {
  url: string;
  topology: QueueDef[];
  /** Default: exit, so the container runtime restarts the process with a clean connection. */
  onLost?: () => void;
}

async function connectWithRetry(url: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await amqp.connect(url);
    } catch (err) {
      if (attempt >= 30) throw err;
      log.warn({ attempt }, 'rabbitmq not reachable, retrying');
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

async function declare(channel: ConfirmChannel, topology: QueueDef[]) {
  await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
  for (const queue of topology) {
    await channel.assertQueue(queue.name, { durable: true });
    await channel.assertQueue(deadLetterQueue(queue.name), { durable: true });
    for (const delay of queue.retryDelaysMs) {
      // A message waits out the TTL here, then falls back into the main queue.
      await channel.assertQueue(retryQueue(queue.name, delay), {
        durable: true,
        arguments: {
          'x-message-ttl': delay,
          'x-dead-letter-exchange': '',
          'x-dead-letter-routing-key': queue.name,
        },
      });
    }
    for (const binding of queue.bindings) {
      await channel.bindQueue(queue.name, EXCHANGE, binding);
    }
  }
}

export async function connectBus({ url, topology, onLost }: BusOptions): Promise<Bus> {
  const connection = await connectWithRetry(url);
  let closing = false;
  const lost = () => {
    if (closing) return;
    closing = true;
    log.error('rabbitmq connection lost');
    (onLost ?? (() => process.exit(1)))();
  };
  connection.on('error', (err) => log.error({ err }, 'rabbitmq connection error'));
  connection.on('close', lost);

  const openChannel = async () => {
    const channel = await connection.createConfirmChannel();
    channel.on('error', (err) => log.error({ err }, 'rabbitmq channel error'));
    channel.on('close', lost);
    return channel;
  };

  const publisher = await openChannel();
  await declare(publisher, topology);

  const consumers: { channel: ConfirmChannel; tag: string }[] = [];
  const inFlight = new Set<Promise<void>>();

  async function handle(
    channel: ConfirmChannel,
    queue: QueueDef,
    message: ConsumeMessage,
    handler: (event: Envelope) => Promise<void>,
  ) {
    // Copies the message elsewhere and acks the original only after the broker
    // confirms the copy, so a crash in between duplicates it rather than losing it.
    const moveTo = async (target: string, attempt: number, error: string) => {
      channel.sendToQueue(target, message.content, {
        persistent: true,
        headers: { [ATTEMPT_HEADER]: attempt, 'x-error': error.slice(0, 1000) },
      });
      await channel.waitForConfirms();
      channel.ack(message);
    };

    const attempt = Number(message.properties.headers?.[ATTEMPT_HEADER] ?? 0);
    let event: Envelope;
    try {
      event = envelopeSchema.parse(JSON.parse(message.content.toString()));
    } catch (err) {
      // It will never parse, so retrying is pointless.
      log.error({ err, queue: queue.name }, 'unreadable message dead-lettered');
      await moveTo(deadLetterQueue(queue.name), attempt, String(err));
      return;
    }

    await withTrace({ correlationId: event.correlationId, causationId: event.id }, async () => {
      try {
        await handler(event);
        channel.ack(message);
      } catch (err) {
        const delay = queue.retryDelaysMs[attempt];
        const context = { err, queue: queue.name, type: event.type, eventId: event.id, attempt };
        if (delay === undefined) {
          log.error(context, 'retries exhausted, message dead-lettered');
          await moveTo(deadLetterQueue(queue.name), attempt, String(err));
        } else {
          log.warn(context, 'handler failed, will retry');
          await moveTo(retryQueue(queue.name, delay), attempt + 1, String(err));
        }
      }
    });
  }

  return {
    async publish(events) {
      for (const event of events) {
        publisher.publish(EXCHANGE, event.type, Buffer.from(JSON.stringify(event)), {
          persistent: true,
          contentType: 'application/json',
          messageId: event.id,
        });
      }
      await publisher.waitForConfirms();
    },

    async consume(queue, prefetch, handler) {
      // Own channel per consumer: prefetch is what holds work back in the broker
      // when this worker or its downstream is slow.
      const channel = await openChannel();
      await channel.prefetch(prefetch);
      const { consumerTag } = await channel.consume(queue.name, (message) => {
        if (!message) return;
        const work = handle(channel, queue, message, handler)
          // Left unacked: the broker redelivers it when the channel closes.
          .catch((err) => log.error({ err, queue: queue.name }, 'could not settle message'))
          .finally(() => inFlight.delete(work));
        inFlight.add(work);
      });
      consumers.push({ channel, tag: consumerTag });
    },

    async close() {
      closing = true;
      await Promise.all(consumers.map((c) => c.channel.cancel(c.tag)));
      await Promise.all(inFlight);
      await connection.close();
    },
  };
}
