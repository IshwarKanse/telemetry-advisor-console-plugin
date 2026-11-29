/* eslint-disable no-undef */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  transform: {
    '\\.[jt]sx?$': 'ts-jest',
  },
  transformIgnorePatterns: ['<rootDir>/node_modules/(?!(@openshift-console|@patternfly))'],
  moduleNameMapper: {
    '\\.css$': '<rootDir>/jest.style-stub.js',
  },
  setupFiles: ['<rootDir>/src/setupTests.ts'],
  coverageDirectory: '<rootDir>/coverage/cov-jest',
};
