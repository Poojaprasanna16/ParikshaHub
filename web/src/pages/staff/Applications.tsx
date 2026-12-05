import { useState } from 'react';
import { Alert, DataTable, Descriptions, Drawer, Input, PageHeader, SectionCard, Spin, StatusTag } from '../../components/ui';
import { useLoad } from '../../lib/hooks';
import { staff } from './data';

const PAGE = 10;

export function Applications() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string>();
  const { data, error, loading } = useLoad(
    () => staff(`/application/admin/applications?page=${page}&size=${PAGE}&search=${encodeURIComponent(search)}`),
    [page, search],
  );

  return (
    <div className="stack">
      <PageHeader
        title="Applications"
        subtitle="Click a row to see its payment record."
        extra={
          <Input.Search
            allowClear
            placeholder="Name or application number"
            style={{ maxWidth: 320 }}
            onSearch={(value) => {
              setSearch(value);
              setPage(1);
            }}
          />
        }
      />
      {error && <Alert type="error" title={error} />}
      <SectionCard>
        <DataTable
          rowKey="applicationNo"
          loading={loading}
          dataSource={data?.items ?? []}
          pagination={{ current: page, pageSize: PAGE, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false }}
          onRow={(row: any) => ({ onClick: () => setOpen(row.applicationNo), style: { cursor: 'pointer' } })}
          columns={[
            { title: 'Number', dataIndex: 'applicationNo' },
            { title: 'Name', dataIndex: 'name' },
            { title: 'Category', dataIndex: 'category', render: (v) => v ?? '—' },
            { title: 'Fee', dataIndex: 'feeStatus', render: (v) => <StatusTag value={v} /> },
            { title: 'Ground floor', dataIndex: 'needsGroundFloor', render: (v) => (v ? 'Yes' : '—') },
            { title: 'Scribe', dataIndex: 'needsScribe', render: (v) => (v ? 'Yes' : '—') },
            { title: 'Applied', dataIndex: 'appliedAt', render: (v) => (v ? new Date(v).toLocaleString() : '—') },
          ]}
        />
      </SectionCard>
      <Drawer title={open} open={Boolean(open)} onClose={() => setOpen(undefined)}>
        {open && <Payment applicationNo={open} />}
      </Drawer>
    </div>
  );
}

function Payment({ applicationNo }: { applicationNo: string }) {
  const { data } = useLoad(() => staff(`/application/admin/applications/${applicationNo}`), [applicationNo]);
  if (!data) return <Spin />;
  return (
    <Descriptions
      column={1}
      bordered
      items={[
        { label: 'Fee', children: <StatusTag value={data.feeStatus} /> },
        { label: 'Payment orders', children: data.orders.map((o: any) => o.status).join(', ') || 'none' },
        { label: 'Refunds', children: data.refunds.length },
        { label: 'Confirmation events', children: data.confirmationEvents },
      ].map((item, key) => ({ key, ...item }))}
    />
  );
}
