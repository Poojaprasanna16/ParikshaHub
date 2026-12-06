import { ArrowLeftOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Alert, Button, DataTable, Flex, Input, PageHeader, SectionCard, StatusTag, Tag } from '../../components/ui';
import { useLoad } from '../../lib/hooks';
import { can } from '../../lib/session';
import { staff } from './data';

const PAGE = 10;

/** The candidates who got a trial admit card. Trial cards are not valid for the exam. */
export function TrialCards() {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const { data, error, loading } = useLoad(
    () => staff(`/examops/admin/admit-cards/preview/people?page=${page}&size=${PAGE}&search=${encodeURIComponent(search)}`),
    [page, search],
  );
  if (!can('seats.manage')) return <Navigate to="/staff" replace />;

  return (
    <div className="stack">
      <PageHeader
        title="Candidates with trial admit cards"
        subtitle="Candidates can see these on their own page, marked as trial. They are not valid for the exam. Discard them to take them back."
        extra={
          <Flex gap={8} wrap>
            <Input.Search
              allowClear
              placeholder="Name or application number"
              style={{ width: 280 }}
              onSearch={(value) => {
                setSearch(value);
                setPage(1);
              }}
            />
            <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/staff/allocation')}>
              Back
            </Button>
          </Flex>
        }
      />
      {data && <span className="muted">{data.total.toLocaleString('en-IN')} trial cards</span>}
      {error && <Alert type="error" title={error} />}
      <SectionCard>
        <DataTable
          rowKey="applicationNo"
          loading={loading}
          dataSource={data?.items ?? []}
          pagination={{ current: page, pageSize: PAGE, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false }}
          columns={[
            { title: 'Application number', dataIndex: 'applicationNo' },
            { title: 'Name', dataIndex: 'name' },
            { title: 'Centre', dataIndex: 'centre' },
            { title: 'Shift', dataIndex: 'shiftTime' },
            { title: 'Seat', dataIndex: 'seat' },
            { title: 'Card', dataIndex: 'status', render: (v: string) => (v === 'ready' ? <Tag color="success">ready</Tag> : <StatusTag value={v} />) },
          ]}
        />
      </SectionCard>
    </div>
  );
}
