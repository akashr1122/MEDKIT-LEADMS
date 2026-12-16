const { check } = require('./crm');

// Use CRM attribution first. Fall back to campaign tags on website bookings.
const raw = `lower(coalesce(nullif(trim(l."customFields"->>'metaPlatform'),''),
  nullif(trim(l."customFields"->'utm'->>'utm_source'),''),trim(l.source),''))`;
const platformSQL = `CASE WHEN ${raw} IN ('fb','facebook') THEN 'fb'
  WHEN ${raw} IN ('ig','instagram') THEN 'ig' ELSE 'other' END`;
function platformKey(value) {
  check(['fb', 'ig', 'other'].includes(value), 'Invalid platform');
  return value;
}
module.exports = { platformSQL, platformKey };
