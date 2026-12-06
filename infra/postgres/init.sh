#!/bin/sh
# Creates one database and one login per service, named <DB_PREFIX>_<service>. Runs once, on an empty data volume.
# CONNECT is revoked from PUBLIC, so a service cannot read another service's data even by mistake.
set -e
P="${DB_PREFIX:-parikshahub}"
psql -v ON_ERROR_STOP=1 --username postgres <<SQL
CREATE ROLE ${P}_application LOGIN PASSWORD '${APPLICATION_DB_PASSWORD}';
CREATE DATABASE ${P}_application OWNER ${P}_application;
REVOKE CONNECT ON DATABASE ${P}_application FROM PUBLIC;
CREATE ROLE ${P}_application_test LOGIN PASSWORD '${APPLICATION_DB_PASSWORD}';
CREATE DATABASE ${P}_application_test OWNER ${P}_application_test;
REVOKE CONNECT ON DATABASE ${P}_application_test FROM PUBLIC;
CREATE ROLE ${P}_examops LOGIN PASSWORD '${EXAMOPS_DB_PASSWORD}';
CREATE DATABASE ${P}_examops OWNER ${P}_examops;
REVOKE CONNECT ON DATABASE ${P}_examops FROM PUBLIC;
CREATE ROLE ${P}_examops_test LOGIN PASSWORD '${EXAMOPS_DB_PASSWORD}';
CREATE DATABASE ${P}_examops_test OWNER ${P}_examops_test;
REVOKE CONNECT ON DATABASE ${P}_examops_test FROM PUBLIC;
CREATE ROLE ${P}_evaluation LOGIN PASSWORD '${EVALUATION_DB_PASSWORD}';
CREATE DATABASE ${P}_evaluation OWNER ${P}_evaluation;
REVOKE CONNECT ON DATABASE ${P}_evaluation FROM PUBLIC;
CREATE ROLE ${P}_evaluation_test LOGIN PASSWORD '${EVALUATION_DB_PASSWORD}';
CREATE DATABASE ${P}_evaluation_test OWNER ${P}_evaluation_test;
REVOKE CONNECT ON DATABASE ${P}_evaluation_test FROM PUBLIC;
CREATE ROLE ${P}_results LOGIN PASSWORD '${RESULTS_DB_PASSWORD}';
CREATE DATABASE ${P}_results OWNER ${P}_results;
REVOKE CONNECT ON DATABASE ${P}_results FROM PUBLIC;
CREATE ROLE ${P}_results_test LOGIN PASSWORD '${RESULTS_DB_PASSWORD}';
CREATE DATABASE ${P}_results_test OWNER ${P}_results_test;
REVOKE CONNECT ON DATABASE ${P}_results_test FROM PUBLIC;
CREATE ROLE ${P}_notification LOGIN PASSWORD '${NOTIFICATION_DB_PASSWORD}';
CREATE DATABASE ${P}_notification OWNER ${P}_notification;
REVOKE CONNECT ON DATABASE ${P}_notification FROM PUBLIC;
CREATE ROLE ${P}_notification_test LOGIN PASSWORD '${NOTIFICATION_DB_PASSWORD}';
CREATE DATABASE ${P}_notification_test OWNER ${P}_notification_test;
REVOKE CONNECT ON DATABASE ${P}_notification_test FROM PUBLIC;
CREATE ROLE ${P}_shared_test LOGIN PASSWORD '${SHARED_TEST_DB_PASSWORD}';
CREATE DATABASE ${P}_shared_test OWNER ${P}_shared_test;
REVOKE CONNECT ON DATABASE ${P}_shared_test FROM PUBLIC;
SQL
