import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

export function createStorage(o: { endpoint: string; accessKeyId: string; secretAccessKey: string; bucket: string }) {
  const s3 = new S3Client({
    endpoint: o.endpoint,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId: o.accessKeyId, secretAccessKey: o.secretAccessKey },
  });
  const Bucket = o.bucket;

  return {
    async ensureBucket() {
      try {
        await s3.send(new HeadBucketCommand({ Bucket }));
      } catch {
        // Another process may create it first; HeadBucket then confirms.
        await s3.send(new CreateBucketCommand({ Bucket })).catch(() => s3.send(new HeadBucketCommand({ Bucket })));
      }
    },
    /** Writing the same key again replaces it, so repeating a job leaves one object. */
    async put(Key: string, body: Buffer, ContentType: string) {
      await s3.send(new PutObjectCommand({ Bucket, Key, Body: body, ContentType }));
    },
    async get(Key: string): Promise<Buffer> {
      const res = await s3.send(new GetObjectCommand({ Bucket, Key }));
      return Buffer.from(await res.Body!.transformToByteArray());
    },
    async list(Prefix: string): Promise<string[]> {
      const keys: string[] = [];
      let ContinuationToken: string | undefined;
      do {
        const page = await s3.send(new ListObjectsV2Command({ Bucket, Prefix, ContinuationToken }));
        keys.push(...(page.Contents ?? []).map((c) => c.Key!));
        ContinuationToken = page.NextContinuationToken;
      } while (ContinuationToken);
      return keys;
    },
  };
}

export type Storage = ReturnType<typeof createStorage>;
