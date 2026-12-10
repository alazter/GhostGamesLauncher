// eslint-disable-next-line @typescript-eslint/no-var-requires
const { compilerOptions } = require('../../tsconfig')

module.exports = {
  displayName: 'Backend',

  moduleDirectories: ['node_modules', '<rootDir>'],
  // Module file extensions for importing
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx'],
  testPathIgnorePatterns: ['./node_modules/'],
  resetMocks: true,

  rootDir: '../..',

  // The root of your source code, typically /src
  // `<rootDir>` is a token Jest substitutes
  roots: ['<rootDir>/src/backend'],

  testMatch: ['**/__tests__/**/*.test.ts'],
  // Jest transformations -- this adds support for TypeScript
  // using ts-jest
  transform: {
    '^.+\\.tsx?$': 'ts-jest',
    // sanitize-html >= 2.17.7 depends on ESM-only htmlparser2 and friends.
    // Jest runs CommonJS, so transpile just those nested packages.
    '^.+[\\\\/]node_modules[\\\\/]sanitize-html[\\\\/]node_modules[\\\\/].+\\.js$':
      [
        'ts-jest',
        {
          isolatedModules: true,
          tsconfig: { allowJs: true, module: 'commonjs' }
        }
      ]
  },
  transformIgnorePatterns: [
    '^(?!.*[\\\\/]node_modules[\\\\/]sanitize-html[\\\\/]node_modules[\\\\/]).*[\\\\/]node_modules[\\\\/]'
  ],

  // Frontend modules imported by backend tests may pull in stylesheets
  moduleNameMapper: {
    '\\.css$': '<rootDir>/src/backend/__mocks__/styleMock.js'
  },

  // Frontend components imported by backend tests pull in stylesheets
  moduleNameMapper: {
    '\\.(css|scss)$': '<rootDir>/src/backend/__mocks__/styleMock.js'
  },

  modulePaths: [compilerOptions.baseUrl]
}
