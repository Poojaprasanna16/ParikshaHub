import { ArrowLeftOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Alert, Button, DataTable, Flex, Input, NameCell, PageHeader, SectionCard, StatusTag, Tag } from '../../components/ui';
import { useLoad } from '../../lib/hooks';
import { groupLabel } from '../../lib/labels';
import { can } from '../../lib/session';
import { staff } from './data';

const PAGE = 10;
const ORDINAL = ['', '1st choice', '2nd choice', '3rd choice'];

export function RunPeople() {
  const { runId } = useParams();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const { data, error, loading } = useLoad(
    () => staff(`/examops/admin/allocation/runs/${runId}/people?page=${page}&size=${PAGE}&search=${encodeURIComponent(search)}`),
    [runId, page, search],
  );
  if (!can('seats.manage')) return <Navigate to="/staff" replace />;

  const run = data?.run;
  return (
    <div className="stack">
      <PageHeader
        title="People in this group"
        subtitle={run ? undefined : 'Loading…'}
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
            <Button icon={<ArrowLeftOutlined />} onClick={() => navigate(-1)}>
              Back
            </Button>
          </Flex>
        }
      />
      {run && (
        <Flex gap={8} wrap align="center">
          <NameCell {...groupLabel(run.cohort)} />
          <StatusTag value={run.status} />
          {run.committed ? <Tag color="success">official seating</Tag> : <Tag>trial run</Tag>}
          <span className="muted">{data.total.toLocaleString('en-IN')} people</span>
        </Flex>
      )}
      {error && <Alert type="error" title={error} />}
      {run && run.status !== 'done' && <Alert type="info" showIcon title="This run has not finished, so nobody has a seat in it yet." />}
      <SectionCard>
        <DataTable
          rowKey="applicationNo"
          loading={loading}
          dataSource={data?.items ?? []}
          pagination={{ current: page, pageSize: PAGE, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false }}
          columns={[
            { title: 'Application number', dataIndex: 'applicationNo' },
            { title: 'Name', dataIndex: 'name' },
            { title: 'District choices', dataIndex: 'choices', render: (c: number[]) => c.join(' / ') },
            {
              title: 'Needs',
              render: (_: unknown, r: any) =>
                r.needsGroundFloor || r.needsScribe ? (
                  <>
                    {r.needsGroundFloor && <Tag color="orange">ground floor</Tag>}
                    {r.needsScribe && <Tag color="purple">scribe</Tag>}
                  </>
                ) : (
                  '—'
                ),
            },
            { title: 'Got', dataIndex: 'choiceGot', render: (n: number | null) => (n ? ORDINAL[n] ?? 'other district' : '—') },
            { title: 'Centre', dataIndex: 'centre', render: (v: number | null) => v ?? '—' },
            { title: 'Shift', dataIndex: 'shiftTime', render: (v: string | null) => v ?? '—' },
            { title: 'Seat', dataIndex: 'seat', render: (v: number | null) => v ?? '—' },
          ]}
        />
      </SectionCard>
    </div>
  );
}
