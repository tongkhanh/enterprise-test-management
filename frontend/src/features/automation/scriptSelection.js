export function effectiveScriptSuite(suites, selectedSuite) {
  if (suites.length === 1) return suites[0][0]
  return suites.some(([id]) => id === selectedSuite) ? selectedSuite : ''
}

export function caseIdOf(script) {
  return String(script.testCase?._id || script.testCase || '')
}

export function scriptMatchesCase(script, testCase) {
  return ['Approved', 'Active'].includes(testCase?.status) &&
    Boolean(script.sourceCaseUpdatedAt && testCase.updatedAt) &&
    new Date(script.sourceCaseUpdatedAt).getTime() === new Date(testCase.updatedAt).getTime()
}

export function scriptMatchesEnvironment(script, targetUrl) {
  return !script.runtimeUrl || Boolean(targetUrl && script.runtimeUrl === targetUrl)
}

export function groupScriptRevisions(scripts) {
  const groups = new Map()
  const ordered = [...scripts].sort((a, b) =>
    (b.revision || 1) - (a.revision || 1) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
  for (const script of ordered) {
    const caseId = caseIdOf(script)
    if (!caseId) continue
    const key = `${caseId}:${script.engine}`
    const group = groups.get(key) || { latest: null, approved: [] }
    if (!group.latest) group.latest = script
    if (script.status === 'Approved' && !script.archivedAt) group.approved.push(script)
    groups.set(key, group)
  }
  return groups
}
