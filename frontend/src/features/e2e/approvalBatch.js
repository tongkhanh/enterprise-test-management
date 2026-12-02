export async function runApprovalBatches(ids, submit, size = 12) {
  const results = [];
  for (let offset = 0; offset < ids.length; offset += size) {
    const batch = ids.slice(offset, offset + size);
    try {
      const response = await submit(batch);
      const byId = new Map((response.results || []).map((entry) => [String(entry.id), entry]));
      results.push(...batch.map((id) => byId.get(String(id)) || { id, success: false, reason: "Không nhận được kết quả cho mục này. Hãy kiểm tra lại trạng thái." }));
    } catch (error) {
      results.push(...batch.map((id) => ({ id, success: false, reason: error.message })));
    }
  }
  const succeeded = results.filter((entry) => entry.success).length;
  return { results, summary: { requested: ids.length, succeeded, failed: ids.length - succeeded } };
}

export function runApprovalItems(ids, submit) {
  return runApprovalBatches(ids, async (batch) => ({
    results: await Promise.all(batch.map(async (id) => {
      try {
        await submit(id);
        return { id, success: true };
      } catch (error) {
        return { id, success: false, reason: error.message };
      }
    })),
  }), 4);
}
