// A small JSON Schema (draft-07) checker for the tests, no dependencies: the keywords the official MCP server.json
// schema (server.schema.json next to this file) uses. Returns a list of "path: problem" lines; empty means valid.
export function validate(schema, value, root = schema, at = '$') {
  const errors = []
  const no = msg => errors.push(`${at}: ${msg}`)
  if (schema === true || schema === undefined) return errors
  if (schema === false) return [`${at}: not allowed`]
  if (schema.$ref) {
    const target = schema.$ref.replace(/^#\//, '').split('/').reduce((o, k) => o?.[k], root)
    if (!target) return [`${at}: unknown $ref ${schema.$ref}`]
    errors.push(...validate(target, value, root, at))
  }
  const type = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value === 'number' && Number.isInteger(value) ? 'integer' : typeof value
  if (schema.type) {
    const types = [].concat(schema.type)
    if (!types.some(t => t === type || (t === 'number' && type === 'integer'))) no(`expected ${types.join('|')}, got ${type}`)
  }
  if (schema.enum && !schema.enum.some(e => JSON.stringify(e) === JSON.stringify(value))) no(`not one of ${JSON.stringify(schema.enum)}`)
  if ('const' in schema && JSON.stringify(schema.const) !== JSON.stringify(value)) no(`must be ${JSON.stringify(schema.const)}`)
  if (type === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) no(`shorter than ${schema.minLength}`)
    if (schema.maxLength !== undefined && value.length > schema.maxLength) no(`longer than ${schema.maxLength}`)
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) no(`does not match ${schema.pattern}`)
    if (schema.format === 'uri') {
      try {
        new URL(value)
      } catch {
        no('not a URI')
      }
    }
  }
  if (type === 'array' && schema.items) value.forEach((v, i) => errors.push(...validate(schema.items, v, root, `${at}[${i}]`)))
  if (type === 'object') {
    for (const k of schema.required ?? []) if (!(k in value)) no(`missing "${k}"`)
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties?.[k]) errors.push(...validate(schema.properties[k], v, root, `${at}.${k}`))
      else if (schema.additionalProperties !== undefined && !(schema.properties && k in schema.properties)) errors.push(...validate(schema.additionalProperties, v, root, `${at}.${k}`))
    }
  }
  for (const s of schema.allOf ?? []) errors.push(...validate(s, value, root, at))
  if (schema.anyOf && !schema.anyOf.some(s => !validate(s, value, root, at).length)) no('matches none of anyOf')
  if (schema.oneOf && schema.oneOf.filter(s => !validate(s, value, root, at).length).length !== 1) no('must match exactly one of oneOf')
  if (schema.not && !validate(schema.not, value, root, at).length) no('matches "not"')
  return errors
}
