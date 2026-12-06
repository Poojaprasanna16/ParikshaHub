import {
  AppstoreOutlined,
  BarChartOutlined,
  FileDoneOutlined,
  FormOutlined,
  HomeOutlined,
  IdcardOutlined,
  LogoutOutlined,
  CalendarOutlined,
  ScanOutlined,
  SolutionOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import type { ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { can, DEPARTMENT_NAMES, signOut, staffInfo, token, type Who } from '../../lib/session';
import { Button, Flex, Layout, Menu, Tag } from '../ui';
import { Brand } from './Brand';

interface Item {
  path: string;
  label: string;
  icon: ReactNode;
  /** Staff permission needed to see the page. */
  need?: string;
}

function Shell({ who, items, title, loginPath }: { who: Who; items: Item[]; title: ReactNode; loginPath: string }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  if (!token(who) || (who === 'staff' && !staffInfo())) return <Navigate to={loginPath} replace />;
  const allowed = items.filter((i) => !i.need || can(i.need));
  // A typed address for another department's page leads back to the overview.
  // Pages below a menu item (such as a list of people) keep that item lit.
  const selected = [...items].filter((i) => pathname === i.path || pathname.startsWith(i.path + '/')).sort((a, b) => b.path.length - a.path.length)[0]?.path ?? pathname;
  const refused = items.some((i) => i.path === pathname && i.need && !can(i.need));

  return (
    <Layout className="shell">
      <Layout.Sider breakpoint="lg" collapsedWidth={0} width={232}>
        <div className="shell__brand">
          <Brand light />
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[selected]}
          items={allowed.map((i) => ({ key: i.path, icon: i.icon, label: <Link to={i.path}>{i.label}</Link> }))}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Header className="shell__header">
          {title}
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
          {refused ? <Navigate to="/staff" replace /> : <Outlet />}
        </Layout.Content>
      </Layout>
    </Layout>
  );
}

export const ApplicantShell = () => (
  <Shell
    who="applicant"
    loginPath="/"
    title={<strong>Applicant portal</strong>}
    items={[
      { path: '/me', label: 'My dashboard', icon: <HomeOutlined /> },
      { path: '/me/apply', label: 'Apply for exam', icon: <FormOutlined /> },
      { path: '/me/admit-card', label: 'Admit card', icon: <IdcardOutlined /> },
      { path: '/me/result', label: 'My marks', icon: <BarChartOutlined /> },
    ]}
  />
);

export function StaffShell() {
  const staff = staffInfo();
  return (
    <Shell
      who="staff"
      loginPath="/staff/login"
      title={
        <Flex gap={8} align="center">
          <strong>{staff?.name}</strong>
          <Tag color="blue">{DEPARTMENT_NAMES[staff?.department ?? '']}</Tag>
        </Flex>
      }
      items={[
        { path: '/staff', label: 'Overview', icon: <AppstoreOutlined /> },
        { path: '/staff/applications', label: 'Applications', icon: <TeamOutlined />, need: 'applications.view' },
        { path: '/staff/allocation', label: 'Seats and admit cards', icon: <FileDoneOutlined />, need: 'seats.manage' },
        { path: '/staff/exams', label: 'Scanning and marks', icon: <ScanOutlined />, need: 'marks.view' },
        { path: '/staff/settings', label: 'Application window', icon: <CalendarOutlined />, need: 'settings.manage' },
        { path: '/staff/accounts', label: 'Staff accounts', icon: <SolutionOutlined />, need: 'staff.manage' },
      ]}
    />
  );
}
