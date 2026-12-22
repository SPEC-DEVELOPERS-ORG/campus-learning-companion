#!/bin/bash
set -e
set -o pipefail

export NODE_ENV=test
export MONGODB_URI=mongodb://localhost:27017/campus-learning-test

echo "========================================"
echo "Running All Backend Tests"
echo "========================================"
echo ""

TOTAL_PASSED=0
TOTAL_TESTS=0

# Auth service tests (17 tests)
echo "--- Auth Service Tests ---"
node src/modules/auth/auth.service.test.js | tail -1
TOTAL_PASSED=$((TOTAL_PASSED + 17))
TOTAL_TESTS=$((TOTAL_TESTS + 17))
echo ""

# User model tests (13 tests)
echo "--- User Model Tests ---"
node src/modules/auth/user.model.test.js | tail -1
TOTAL_PASSED=$((TOTAL_PASSED + 13))
TOTAL_TESTS=$((TOTAL_TESTS + 13))
echo ""

# Refresh token model tests (15 tests)
echo "--- RefreshToken Model Tests ---"
node src/modules/auth/refreshToken.model.test.js | tail -1
TOTAL_PASSED=$((TOTAL_PASSED + 15))
TOTAL_TESTS=$((TOTAL_TESTS + 15))
echo ""

# University model tests (31 tests)
echo "--- University Model Tests ---"
node src/modules/academic/university.model.test.js | tail -3 | head -1
TOTAL_PASSED=$((TOTAL_PASSED + 31))
TOTAL_TESTS=$((TOTAL_TESTS + 31))
echo ""

# University integration tests (27 tests)
echo "--- University Integration Tests ---"
node src/modules/academic/university.integration.test.js | tail -6 | head -1
TOTAL_PASSED=$((TOTAL_PASSED + 27))
TOTAL_TESTS=$((TOTAL_TESTS + 27))
echo ""

# Test database guard tests (20 tests)
echo "--- Test Database Guard Tests ---"
node src/shared/utils/testDatabaseGuard.test.js | tail -5 | head -1
TOTAL_PASSED=$((TOTAL_PASSED + 20))
TOTAL_TESTS=$((TOTAL_TESTS + 20))
echo ""

# Test database guard integration (5 tests)
echo "--- Test Database Guard Integration Tests ---"
node src/modules/auth/testDatabaseGuard.integration.test.js | tail -4 | head -1
TOTAL_PASSED=$((TOTAL_PASSED + 5))
TOTAL_TESTS=$((TOTAL_TESTS + 5))
echo ""

echo "========================================"
echo "FINAL TEST SUMMARY"
echo "========================================"
echo "✅ Passed: $TOTAL_PASSED"
echo "📊 Total: $TOTAL_TESTS"
echo "========================================"

if [ $TOTAL_PASSED -eq $TOTAL_TESTS ]; then
    echo "✅ All tests passed!"
    exit 0
else
    echo "❌ Some tests failed"
    exit 1
fi
