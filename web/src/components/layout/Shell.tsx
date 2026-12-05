import {
  AppstoreOutlined,
  BarChartOutlined,
  FileDoneOutlined,
  FormOutlined,
  HomeOutlined,
  IdcardOutlined,
  LogoutOutlined,
  ScanOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import type { ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { signOut, token, type Who } from '../../lib/session';
import { Button, Layout, Menu } from '../ui';
import { Brand } from './Brand';

interface Item {
  path: string;
  label: string;
  icon: ReactNode;
}

function Shell({ who, items, title, loginPath }: { who: Who; items: Item[]; title: string; loginPath: string }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  if (!token(who)) return <Navigate to={loginPath} replace />;

  return (
    <Layout className="shell">
      <Layout.Sider breakpoint="lg" collapsedWidth={0} width={232}>
        <div className="shell__brand">
          <Brand light />
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[pathname]}
          items={items.map((i) => ({ key: i.path, icon: i.icon, label: <Link to={i.path}>{i.label}</Link> }))}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Header className="shell__header">
          <strong>{title}</strong>
          <Button
            icon={<LogoutOutlined />}
            onClick={() => {
              signOut(who);
              navigate(loginPath);
            }}
          >
            Sign out
          </Button>
        </Layout.Header>
        <Layout.Content className="shell__content">
          <Outlet />
        </Layout.Content>
      </Layout>
    </Layout>
  );
}

export const ApplicantShell = () => (
  <Shell
    who="applicant"
    loginPath="/"
    title="Applicant portal"
    items={[
      { path: '/me', label: 'My dashboard', icon: <HomeOutlined /> },
      { path: '/me/apply', label: 'Apply for exam', icon: <FormOutlined /> },
      { path: '/me/admit-card', label: 'Admit card', icon: <IdcardOutlined /> },
      { path: '/me/result', label: 'My marks', icon: <BarChartOutlined /> },
    ]}
  />
);

export const StaffShell = () => (
  <Shell
    who="staff"
    loginPath="/staff/login"
    title="Exam staff console"
    items={[
      { path: '/staff', label: 'Overview', icon: <AppstoreOutlined /> },
      { path: '/staff/applications', label: 'Applications', icon: <TeamOutlined /> },
      { path: '/staff/allocation', label: 'Seats and admit cards', icon: <FileDoneOutlined /> },
      { path: '/staff/exams', label: 'Scanning and marks', icon: <ScanOutlined /> },
    ]}
  />
);
