const encodedSize = (value) => Buffer.byteLength(JSON.stringify(value), 'utf8');

function clipText(value, budget) {
  const text = typeof value === 'string' ? value.trim() : '';
  const sample = text.slice(0, budget);
  if (sample.length === text.length && encodedSize(sample) <= budget) return sample;
  const excerpt = (end) => `${sample.slice(0, end).replace(/[\uD800-\uDBFF]$/, '')}…`;
  let low = 0;
  let high = sample.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (encodedSize(excerpt(middle)) <= budget) low = middle;
    else high = middle - 1;
  }
  return excerpt(low);
}

function textList(value, budget, maxItems = 30) {
  const items = (Array.isArray(value) ? value : []).filter((item) => typeof item === 'string' && item.trim()).slice(0, maxItems);
  if (!items.length) return [];
  const lengths = items.map((item) => encodedSize(item.slice(0, budget)));
  if (1 + items.length + lengths.reduce((sum, size) => sum + size, 0) <= budget) return items.map((item) => item.trim());
  const fairShare = Math.floor((budget - items.length - 1) / items.length);
  const spare = lengths.reduce((sum, size) => sum + Math.max(0, fairShare - size), 0);
  const longItems = lengths.filter((size) => size > fairShare).length;
  return items.map((item) => clipText(item, fairShare + Math.floor(spare / (longItems || 1))));
}

function fields(record, text, lists = {}) {
  return Object.fromEntries([
    ...Object.entries(text).map(([key, budget]) => [key, clipText(record[key], budget)]).filter(([, value]) => value),
    ...Object.entries(lists).map(([key, budget]) => [key, textList(record[key], budget)]).filter(([, value]) => value.length),
  ]);
}

function primaryBasis(record, criteria) {
  const externalCode = record.externalReference?.externalId;
  return {
    ...fields({
      name: record.title || record.name, code: record.requirementId || record.code || externalCode,
      scope: record.scope?.name || record.scope,
    }, { name: 520, code: 220, scope: 700 }),
    ...fields(record, {
      actor: 600, priority: 40, risk: 40,
      objective: 1700, description: 6000, summary: 2500, trigger: 900, businessValue: 1000,
    }, {
      actors: 800, secondaryActors: 600, inScope: 1000, outOfScope: 1000,
      preconditions: 1400, mainFlow: 4500, alternateFlows: 2700, exceptionFlows: 2700, postconditions: 1500,
      businessRules: 2100, nonFunctionalRequirements: 1300, specialRequirements: 1100,
      testDataRequirements: 1100, dataRestrictions: 900, assumptions: 1100, dependencies: 1000,
    }),
    acceptanceCriteria: textList(criteria, 19000),
  };
}

function relatedBasis(groups) {
  return Object.fromEntries(Object.entries(groups).map(([kind, records]) => {
    const excerpts = [];
    let remaining = 3600;
    for (const record of records.slice(0, 10)) {
      const excerpt = fields({
        name: record.title || record.name, scope: record.scope?.name || record.scope,
        description: record.description || record.summary, mainFlow: record.mainFlow,
        alternateFlows: record.alternateFlows, exceptionFlows: record.exceptionFlows,
        businessRules: record.businessRules, nonFunctionalRequirements: record.nonFunctionalRequirements,
        acceptanceCriteria: (record.acceptanceCriteria || []).map((item) => item?.criteria || item),
      }, { name: 240, scope: 200, description: 420 }, {
        acceptanceCriteria: 360, businessRules: 280, nonFunctionalRequirements: 200, mainFlow: 350,
        alternateFlows: 240, exceptionFlows: 240,
      });
      const size = encodedSize(excerpt) + 1;
      if (size <= remaining) {
        excerpts.push(excerpt);
        remaining -= size;
      }
    }
    return [kind, excerpts];
  }));
}

function planContext(plan) {
  return {
    ...fields(plan, {
      name: 500, scope: 2200, testStrategy: 2100, environmentRequirements: 1200,
    }, {
      outOfScope: 1300, objectives: 1300, testLevels: 800, testTypes: 1000, coverageTargets: 1700,
      productRisks: 2400, testDataRequirements: 1300,
    }),
    environmentSpecifications: textList((plan.environmentSpecifications || []).slice(0, 20)
      .map((row) => `${row?.category || ''}: ${row?.specification || ''}`), 1400),
    planningContext: fields(plan.planningContext || {}, { releaseOrSprint: 300, changeType: 200, releaseGoal: 700, systemLifecycle: 100 }, { moduleOrFeatures: 650 }),
    planningConstraints: fields(plan.planningConstraints || {}, {}, { criticalFunctions: 1200, compliance: 850, nfrOrSla: 850, dataEnvironmentLimits: 850 }),
    passFailCriteria: fields(plan.passFailCriteria || {}, { testCasePass: 650, testCaseFail: 650, testCycleCompletion: 500 }, {}),
  };
}

function generationOptions(context) {
  const options = fields(context, {
    scopeMode: 80, polarity: 80, detailLevel: 80, generationMode: 100, readinessStatus: 100,
  }, {
    techniques: 750, assumptions: 1300,
  });
  options.includeSecurity = context.includeSecurity;
  options.includeAccessibility = context.includeAccessibility;
  options.environmentContext = fields(context.environmentContext || {}, { applicationType: 150, technicalConstraints: 1400 }, {
    browsers: 500, operatingSystems: 500, devices: 500,
  });
  options.references = textList((context.references || []).map((ref) =>
    [ref.type, ref.title, ref.version, ref.url, ref.notes].filter(Boolean).join(' · ')), 3500, 20);
  return options;
}

function profileContext(profile) {
  return fields({
    name: profile.name, description: profile.description,
    roles: (profile.roles || []).map((role) => role?.name),
  }, { name: 420, description: 1200 }, { roles: 900 });
}

module.exports = { primaryBasis, relatedBasis, planContext, generationOptions, profileContext };
