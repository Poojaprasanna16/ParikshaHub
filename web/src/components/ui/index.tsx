// The one doorway to Ant Design: pages import from here, never from 'antd'.
import { Card, Col, Empty, Row, Table, Tag, type TableProps } from 'antd';
import type { ReactNode } from 'react';

export {
  Alert,
  App as AntApp,
  Button,
  Col,
  ConfigProvider,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Form,
  Input,
  InputNumber,
  Layout,
  Menu,
  Modal,
  Popconfirm,
  Progress,
  Result,
  Row,
  Select,
  Spin,
  Steps,
  Switch,
  Tabs,
  Tag,
  Upload,
  Checkbox,
} from 'antd';

/** Puts the required asterisk after the field name, on every form. */
export const formDefaults = {
  requiredMark: (label: ReactNode, { required }: { required: boolean }) => (
    <>
      {label}
      {required && <span className="required-mark">*</span>}
    </>
  ),
};

export function PageHeader({ title, subtitle, extra }: { title: string; subtitle?: string; extra?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {extra}
    </div>
  );
}

export function SectionCard({ title, extra, children }: { title?: ReactNode; extra?: ReactNode; children: ReactNode }) {
  return (
    <Card className="card" title={title} extra={extra}>
      {children}
    </Card>
  );
}

export interface Stat {
  label: string;
  value: ReactNode;
  icon: ReactNode;
  tone?: 'success' | 'warning' | 'danger' | 'navy';
}

export function StatCards({ items }: { items: Stat[] }) {
  return (
    <Row gutter={[16, 16]}>
      {items.map((s) => (
        <Col key={s.label} xs={24} sm={12} lg={Math.max(6, 24 / items.length)}>
          <Card className="card">
            <div className="stat">
              <span className={`stat__icon ${s.tone ? `stat__icon--${s.tone}` : ''}`}>{s.icon}</span>
              <div>
                <div className="stat__label">{s.label}</div>
                <div className="stat__value">{s.value}</div>
              </div>
            </div>
          </Card>
        </Col>
      ))}
    </Row>
  );
}

export function DataTable<T extends object>({ empty = 'Nothing to show yet', ...props }: TableProps<T> & { empty?: string }) {
  return <Table<T> size="middle" scroll={{ x: 'max-content' }} locale={{ emptyText: <Empty description={empty} /> }} {...props} />;
}

/** A readable name for test or real data, with its short code and a test tag. */
export function NameCell({ name, code, test }: { name: string; code?: string; test: boolean }) {
  return (
    <span>
      <strong>{name}</strong> {code && <span className="muted mono">{code}</span>} {test ? <Tag>test data</Tag> : <Tag color="success">real</Tag>}
    </span>
  );
}

const LABELS: Record<string, string> = { not_applied: 'not applied' };

const TONES: Record<string, string> = {
  paid: 'success',
  waived: 'processing',
  unpaid: 'warning',
  done: 'success',
  queued: 'processing',
  failed: 'error',
  corrupt: 'error',
  conflict: 'warning',
};

export const StatusTag = ({ value }: { value: string }) => <Tag color={TONES[value]}>{LABELS[value] ?? value}</Tag>;
