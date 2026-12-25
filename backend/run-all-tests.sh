#!/bin/bash
set -uo pipefail

cd "$(dirname "$0")"

export NODE_ENV=test

if [ -z "${JWT_ACCESS_SECRET:-}" ]; then
  export JWT_ACCESS_SECRET="test-access-$(node -e "console.log(crypto.randomUUID())")-test-access"
fi
if [ -z "${JWT_REFRESH_SECRET:-}" ]; then
  export JWT_REFRESH_SECRET="test-refresh-$(node -e "console.log(crypto.randomUUID())")-test-refresh"
fi
if [ -z "${CSRF_SECRET:-}" ]; then
  export CSRF_SECRET="test-csrf-$(node -e "console.log(crypto.randomUUID())")-test-csrf"
fi
if [ -z "${MFA_ENCRYPTION_KEY:-}" ]; then
  export MFA_ENCRYPTION_KEY="test-mfa-$(node -e "console.log(crypto.randomUUID())")-test-mfa"
fi

TEST_RUN_ID="${TEST_RUN_ID:-$(node -e "console.log(crypto.randomUUID())" 2>/dev/null || uuidgen 2>/dev/null | tr '[:upper:]' '[:lower:]' || true)}"
if [ -z "$TEST_RUN_ID" ]; then
  echo "❌ Failed to generate a UUID test run ID; refusing to run tests."
  exit 1
fi
export TEST_RUN_ID
export MONGODB_URI="mongodb://localhost:27017/campus-learning-test-${TEST_RUN_ID}"

TOTAL_PASSED=0
TOTAL_TESTS=0
TOTAL_FAILED=0
FAILED_SUITES=0

cleanup() {
  local exit_status=$?
  echo ""
  echo "🧹 Dropping isolated test database: campus-learning-test-${TEST_RUN_ID}"
  node --input-type=module -e "
import { dropTestDatabase } from './src/shared/utils/testDatabaseGuard.js';
await dropTestDatabase(process.env.MONGODB_URI, 'test');
" 2>/dev/null || echo "⚠️  Could not drop test database (may not exist or MongoDB unavailable)"
  exit "$exit_status"
}
trap cleanup EXIT

extract_number() {
  local output="$1"
  local pattern="$2"
  printf '%s\n' "$output" | grep -oE "$pattern" | tail -n 1 | grep -oE '[0-9]+' || true
}

run_suite() {
  local label="$1"
  shift

  echo "--- ${label} ---"
  local output status total passed failed
  output=$("$@" 2>&1)
  status=$?

  total=$(extract_number "$output" '(Total Tests|Total Integration Tests|Total): [0-9]+')
  if [ -z "$total" ]; then
    total=$(extract_number "$output" 'ℹ tests [0-9]+')
  fi
  if [ -z "$total" ]; then
    total=$(extract_number "$output" 'All [0-9]+( rate limiting)? tests passed')
  fi
  if [ -z "$total" ]; then
    total=$(printf '%s\n' "$output" | grep -cE '^✅ PASS:' || true)
  fi

  passed=$(extract_number "$output" 'Passed: [0-9]+')
  if [ -z "$passed" ]; then
    passed=$(extract_number "$output" 'ℹ pass [0-9]+')
  fi
  if [ -z "$passed" ]; then
    passed=$(extract_number "$output" 'All [0-9]+( rate limiting)? tests passed')
  fi
  if [ -z "$passed" ]; then
    passed=$(printf '%s\n' "$output" | grep -cE '^✅ PASS:' || true)
  fi

  failed=$(extract_number "$output" 'Failed: [0-9]+')
  if [ -z "$failed" ]; then
    failed=$(extract_number "$output" 'ℹ fail [0-9]+')
  fi
  if [ -z "$failed" ]; then
    failed=$(extract_number "$output" '([0-9]+) test\(s\) [Ff][Aa][Ii][Ll][Ee][Dd]')
  fi

  if [ -z "$total" ] && [ -n "$passed" ] && [ -n "$failed" ]; then
    total=$((passed + failed))
  fi
  if [ "$status" -ne 0 ] && { [ -z "$failed" ] || [ "$failed" -eq 0 ]; }; then
    failed=1
  fi
  if [ -z "$failed" ]; then
    failed=0
  fi
  if [ -z "$passed" ]; then
    passed=$((total - failed))
    if [ "$passed" -lt 0 ]; then passed=0; fi
  fi
  if [ -z "$total" ]; then
    total=$((passed + failed))
  fi
  if [ "$total" -lt $((passed + failed)) ]; then
    total=$((passed + failed))
  fi

  TOTAL_PASSED=$((TOTAL_PASSED + passed))
  TOTAL_TESTS=$((TOTAL_TESTS + total))
  TOTAL_FAILED=$((TOTAL_FAILED + failed))

  if [ "$status" -eq 0 ] && [ "$failed" -eq 0 ]; then
    echo "✓ ${label}: ${passed}/${total} tests passed"
  else
    FAILED_SUITES=$((FAILED_SUITES + 1))
    echo "✗ ${label}: suite failed (exit ${status}, passed ${passed}/${total}, failed ${failed})"
    printf '%s\n' "$output" | tail -n 100
  fi
  echo ""
}

echo "========================================"
echo "Running All Backend Tests"
echo "Test Run ID: ${TEST_RUN_ID}"
echo "Database: ${MONGODB_URI}"
echo "========================================"
echo ""

run_suite "Auth Service Tests" node src/modules/auth/auth.service.test.js
run_suite "User Model Tests" node src/modules/auth/user.model.test.js
run_suite "RefreshToken Model Tests" node src/modules/auth/refreshToken.model.test.js
run_suite "University Model Tests" node src/modules/academic/university.model.test.js
run_suite "University Integration Tests" node src/modules/academic/university.integration.test.js
run_suite "Test Database Guard Tests" node src/shared/utils/testDatabaseGuard.test.js
run_suite "Test Database Guard Integration Tests" node src/modules/auth/testDatabaseGuard.integration.test.js
run_suite "Signing Secret Validation Tests" node src/config/env.test.js
run_suite "Seed Safety Tests" node seed-dev.test.js
run_suite "Auth Contract Documentation Tests" node src/modules/auth/auth.contract.test.js
run_suite "Role Middleware Tests" node src/shared/middleware/role.middleware.test.js
run_suite "Auth Security Integration Tests" node src/modules/auth/auth.security.integration.test.js
run_suite "Auth Activity Integration Tests" node src/modules/auth/auth.activity.integration.test.js
run_suite "Auth Lifecycle Integration Tests" node src/modules/auth/auth.lifecycle.integration.test.js
run_suite "Auth Cookie and CSRF Integration Tests" node src/modules/auth/auth.cookie.integration.test.js
run_suite "TOTP Unit Tests" node src/modules/auth/totp.test.js
run_suite "Auth MFA Integration Tests" node src/modules/auth/auth.mfa.integration.test.js
run_suite "Email Service Tests" node src/shared/services/email.service.test.js
run_suite "Auth HTTP Integration Tests" node src/modules/auth/auth.http.test.js
run_suite "Auth Rate Limiting Tests" node src/modules/auth/auth.ratelimit.test.js
run_suite "Academic Unit Tests" node --test tests/academic.test.js
run_suite "Request Center Tests" node --test tests/request.test.js

echo "========================================"
echo "FINAL TEST SUMMARY"
echo "========================================"
echo "✅ Passed: ${TOTAL_PASSED}"
echo "❌ Failed: ${TOTAL_FAILED}"
echo "📊 Total: ${TOTAL_TESTS}"
echo "Failed suites: ${FAILED_SUITES}"
echo "========================================"

if [ "$FAILED_SUITES" -eq 0 ] && [ "$TOTAL_FAILED" -eq 0 ]; then
  echo "✅ All tests passed!"
  exit 0
else
  echo "❌ Some tests failed"
  exit 1
fi
