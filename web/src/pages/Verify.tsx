import { Brand } from '../components/layout/Brand';
import { Descriptions, Result, SectionCard, Spin } from '../components/ui';
import { request } from '../lib/api';
import { useLoad } from '../lib/hooks';

/** Where the QR code on an admit card leads. No sign-in needed. */
export function Verify({ token }: { token: string }) {
  const { data, error, loading } = useLoad<any>(() => request(`/examops/verify/${encodeURIComponent(token)}`), [token]);
  return (
    <div className="center-page">
      <SectionCard title={<Brand />}>
        {loading && <Spin />}
        {error && <Result status="warning" title="Could not check right now" subTitle="Please try again." />}
        {data && !data.valid && <Result status="error" title="NOT VALID" subTitle={data.reason} />}
        {data?.valid && (
          <>
            <Result status="success" title="VALID admit card" />
            <Descriptions
              column={1}
              bordered
              items={[
                { label: 'Application', children: data.applicationNo },
                { label: 'Name', children: data.name },
                { label: 'Centre', children: data.centre },
                { label: 'Shift', children: data.shift },
                { label: 'Card version', children: data.version },
              ].map((item, key) => ({ key, ...item }))}
            />
          </>
        )}
      </SectionCard>
    </div>
  );
}
