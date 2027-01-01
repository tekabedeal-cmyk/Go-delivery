// Metro config with pnpm-workspace monorepo support: watch the workspace
// root so @go-foodie/design-tokens and @go-foodie/shared (TS sources, consumed
// via workspace links) hot-reload and bundle correctly.
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];

module.exports = config;
