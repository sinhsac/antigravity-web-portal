module.exports = {
  apps: [
    {
      name: 'myai-agy',
      script: './server.js',
      cwd: '/var/www/html/sites/sunbabe/public_html/myai.hotrogiaiphapso.info',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        PORT: 3456,
        HOST: '127.0.0.1',
      },
      out_file: './logs/pm2-out.log',
      error_file: './logs/pm2-error.log',
      merge_logs: true,
      time: true,
    },
  ],
};
