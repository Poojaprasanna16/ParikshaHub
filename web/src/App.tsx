import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ApplicantShell, StaffShell } from './components/layout/Shell';
import { AntApp, ConfigProvider, formDefaults } from './components/ui';
import { Landing } from './pages/Landing';
import { StaffLogin } from './pages/StaffLogin';
import { Verify } from './pages/Verify';
import { AdmitCard } from './pages/applicant/AdmitCard';
import { Apply } from './pages/applicant/Apply';
import { Dashboard } from './pages/applicant/Dashboard';
import { Result } from './pages/applicant/Result';
import { Allocation } from './pages/staff/Allocation';
import { Applications } from './pages/staff/Applications';
import { Exams } from './pages/staff/Exams';
import { Overview } from './pages/staff/Overview';
import { RunPeople } from './pages/staff/RunPeople';
import { TrialCards } from './pages/staff/TrialCards';
import { Settings } from './pages/staff/Settings';
import { antdTheme } from './theme/antdTheme';

function Home() {
  // The QR code on an admit card opens /?verify=<token>.
  const verify = new URLSearchParams(location.search).get('verify');
  return verify ? <Verify token={verify} /> : <Landing />;
}

export function App() {
  return (
    <ConfigProvider theme={antdTheme()} form={formDefaults}>
      <AntApp>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/staff/login" element={<StaffLogin />} />
            <Route path="/me" element={<ApplicantShell />}>
              <Route index element={<Dashboard />} />
              <Route path="apply" element={<Apply />} />
              <Route path="admit-card" element={<AdmitCard />} />
              <Route path="result" element={<Result />} />
            </Route>
            <Route path="/staff" element={<StaffShell />}>
              <Route index element={<Overview />} />
              <Route path="applications" element={<Applications />} />
              <Route path="allocation" element={<Allocation />} />
              <Route path="exams" element={<Exams />} />
              <Route path="runs/:runId" element={<RunPeople />} />
              <Route path="trial-cards" element={<TrialCards />} />
              <Route path="settings" element={<Settings />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AntApp>
    </ConfigProvider>
  );
}
