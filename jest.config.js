module.exports = {
  testEnvironment: 'node',
  transform: {
    '^.+\\.ts$': 'ts-jest',
  },
  collectCoverageFrom: ['**/*.(t|j)s', '!**/node_modules/**', '!dist/**', '!coverage/**'],
  coverageDirectory: './coverage',
  coverageReporters: ['json', 'html'],
};
