/**
 * Safe variable substitution for message templates (brief section 16/17).
 * Only ever substitutes from an explicit, caller-supplied key/value map --
 * never reflects arbitrary object properties, so a template body can never
 * pull in a database field the caller didn't deliberately pass in.
 */

const VARIABLE_PATTERN = /\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g

export function renderTemplate(body: string, variables: Record<string, string | number | undefined | null>): string {
  return body.replace(VARIABLE_PATTERN, (match, name: string) => {
    const value = variables[name]
    return value === undefined || value === null || value === '' ? match : String(value)
  })
}

/** Which {variables} a template body actually references -- used to warn an
 * admin editing a template if they typed a variable no one will ever fill in. */
export function extractTemplateVariables(body: string): string[] {
  const found = new Set<string>()
  for (const match of body.matchAll(VARIABLE_PATTERN)) found.add(match[1])
  return Array.from(found)
}
