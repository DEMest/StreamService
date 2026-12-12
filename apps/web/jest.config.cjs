const nextJest = require('next/jest');

module.exports = nextJest({ dir: './' })({
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
});
