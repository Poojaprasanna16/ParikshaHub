import { useState } from 'react';
import { Alert, Button, Flex, Input, PageHeader, SectionCard, Tag } from '../../components/ui';
import { useAction, useLoad } from '../../lib/hooks';
import { getWindow, when } from '../../lib/settings';
import { staff } from './data';

/** The value a datetime-local box wants, in the browser's own time zone. */
const toBox = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export function Settings() {
  const { data, reload } = useLoad(getWindow);
  const { busy, act } = useAction();
  const [value, setValue] = useState<string>();
  const shown = value ?? (data?.closesAt ? toBox(data.closesAt) : '');
  // The box allows absurd years, so check before sending.
  const chosen = shown ? new Date(shown) : undefined;
  const valid = chosen !== undefined && chosen.getFullYear() >= 2020 && chosen.getFullYear() <= 2100;

  const save = (closesAt: string | null, text: string) =>
    act(async () => {
      await staff('/application/admin/settings/closing', { closesAt }, 'PUT');
      setValue(undefined);
      await reload();
    }, text);

  return (
    <div className="stack">
      <PageHeader title="Application window" subtitle="After the closing date nobody can register, apply or start a payment." />
      <SectionCard title="Closing date">
        <Flex vertical gap={16}>
          <div>
            Now:{' '}
            {data ? (
              data.open ? <Tag color="success">open{data.closesAt ? `, closes ${when(data.closesAt)}` : ', no closing date set'}</Tag> : <Tag color="error">closed on {when(data.closesAt!)}</Tag>
            ) : (
              '…'
            )}
          </div>
          <Flex gap={8} wrap>
            <Input type="datetime-local" min="2020-01-01T00:00" max="2100-12-31T23:59" status={shown && !valid ? 'error' : undefined} style={{ width: 240 }} value={shown} onChange={(e) => setValue(e.target.value)} />
            <Button type="primary" loading={busy} disabled={!valid} onClick={() => save(chosen!.toISOString(), 'Closing date saved')}>
              Save
            </Button>
            <Button loading={busy} disabled={!data?.closesAt} onClick={() => save(null, 'Applications are open with no closing date')}>
              Remove closing date
            </Button>
          </Flex>
          <Alert
            type="info"
            showIcon
            title="Run seat allocation after the closing date."
            description="People who finish applying after seats are made official would get no seat. Payments already started before the closing date are still settled."
          />
        </Flex>
      </SectionCard>
    </div>
  );
}
