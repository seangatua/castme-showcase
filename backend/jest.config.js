module.exports = {
  testEnvironment: "node",
  testMatch: ["**/__tests__/**/*.test.js"],
  collectCoverageFrom: ["lib/**/*.js", "routes/**/*.js", "!**/__tests__/**"],
};
