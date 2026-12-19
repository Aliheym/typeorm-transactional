module.exports = {
  testEnvironment: 'node',
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: { target: 'ES6' } }],
  },
  collectCoverageFrom: ['**/*.(t|j)s', '!**/node_modules/**', '!dist/**', '!coverage/**'],
  coverageDirectory: './coverage',
  coverageReporters: ['json', 'html'],
};
