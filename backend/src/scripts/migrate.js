require('dotenv').config();
const fs = require('node:fs/promises');
const path = require('node:path');
const { Umzug, SequelizeStorage } = require('umzug');
const { sequelize } = require('../config/database');
const { User } = require('../models');

const runner = new Umzug({
  storage: new SequelizeStorage({ sequelize }),
  logger: console,
  migrations: {
    glob: path.join(__dirname, '../migrations/*.sql'),
    resolve: ({ name, path: file }) => ({
      name,
      up: async () => {
        const sql = await fs.readFile(file, 'utf8');
        await sequelize.transaction(transaction => sequelize.query(sql, { transaction }));
      },
    }),
  },
});

async function migrate() {
  await runner.up();
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (email && password && !await User.findOne({ where: { email } })) {
    await User.create({ name: process.env.ADMIN_NAME || 'Admin', email, password, role: 'admin' });
    console.log('Created admin account.');
  }
}

migrate().catch(error => {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
}).finally(() => sequelize.close());
