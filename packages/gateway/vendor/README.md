# Vendored packages

## agent-cron

Source: https://github.com/its-ahoh/agent-cron

The automation scheduler (`src/automations/scheduler.ts`) uses agent-cron as a
library. It is not on the npm registry, and npm 12 refuses git and URL
dependencies by default, so the package is kept here as a tarball and
installed with a `file:` dependency.

To update it:

```sh
# in a checkout of agent-cron, at the commit you want
npm pack --pack-destination <codey>/packages/gateway/vendor

# in codey: remove the old tarball, then
npm install file:packages/gateway/vendor/agent-cron-<version>.tgz -w @codey/gateway
```

Current tarball: agent-cron 0.2.0, built from commit
12bbab8e9614a53d10a8b58e11362a42b5dba9f2.
