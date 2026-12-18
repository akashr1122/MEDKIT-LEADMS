// Meta sometimes exports a permission warning in place of the actual names.
function validAdName(value) {
  return typeof value === 'string' && !!value.trim() &&
    !/^you don['’]t have enough permissions\.? please refer to this help page/i.test(value.trim());
}

function cleanAdFields(fields) {
  for (const key of ['adName', 'adSetName', 'campaignName']) {
    if (fields && !validAdName(fields[key])) delete fields[key];
  }
  return fields;
}

module.exports = { validAdName, cleanAdFields };
