-- One database and one login per service. CONNECT is revoked from PUBLIC, so a
-- service cannot read another service's data even by mistake.
CREATE ROLE application LOGIN PASSWORD 'application';
CREATE ROLE examops LOGIN PASSWORD 'examops';
CREATE ROLE evaluation LOGIN PASSWORD 'evaluation';
CREATE ROLE results LOGIN PASSWORD 'results';
CREATE ROLE notification LOGIN PASSWORD 'notification';
CREATE ROLE shared_test LOGIN PASSWORD 'shared_test';

CREATE DATABASE application OWNER application;
CREATE DATABASE examops OWNER examops;
CREATE DATABASE evaluation OWNER evaluation;
CREATE DATABASE results OWNER results;
CREATE DATABASE notification OWNER notification;
CREATE DATABASE shared_test OWNER shared_test;

REVOKE CONNECT ON DATABASE application FROM PUBLIC;
REVOKE CONNECT ON DATABASE examops FROM PUBLIC;
REVOKE CONNECT ON DATABASE evaluation FROM PUBLIC;
REVOKE CONNECT ON DATABASE results FROM PUBLIC;
REVOKE CONNECT ON DATABASE notification FROM PUBLIC;
REVOKE CONNECT ON DATABASE shared_test FROM PUBLIC;

-- Used only by the application service's tests.
CREATE ROLE application_test LOGIN PASSWORD 'application_test';
CREATE DATABASE application_test OWNER application_test;
REVOKE CONNECT ON DATABASE application_test FROM PUBLIC;

-- Used only by the examops service's tests.
CREATE ROLE examops_test LOGIN PASSWORD 'examops_test';
CREATE DATABASE examops_test OWNER examops_test;
REVOKE CONNECT ON DATABASE examops_test FROM PUBLIC;

-- Used only by the evaluation service's tests.
CREATE ROLE evaluation_test LOGIN PASSWORD 'evaluation_test';
CREATE DATABASE evaluation_test OWNER evaluation_test;
REVOKE CONNECT ON DATABASE evaluation_test FROM PUBLIC;

-- Used only by the results service's tests.
CREATE ROLE results_test LOGIN PASSWORD 'results_test';
CREATE DATABASE results_test OWNER results_test;
REVOKE CONNECT ON DATABASE results_test FROM PUBLIC;

-- Used only by the notification service's tests.
CREATE ROLE notification_test LOGIN PASSWORD 'notification_test';
CREATE DATABASE notification_test OWNER notification_test;
REVOKE CONNECT ON DATABASE notification_test FROM PUBLIC;
