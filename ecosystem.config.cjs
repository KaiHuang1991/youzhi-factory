/** PM2：单实例，勿改 instances / exec_mode 为 cluster */
module.exports = {
  apps: [
    {
      name: "youzhi",
      cwd: __dirname,
      script: "node_modules/next/dist/bin/next",
      args: "start -H 127.0.0.1 -p 3000",
      instances: 1,
      exec_mode: "fork",
      env: {
        NODE_ENV: "production",
        SQLITE_PATH: process.env.SQLITE_PATH || `${__dirname}/data/factory.db`,
      },
    },
  ],
};
