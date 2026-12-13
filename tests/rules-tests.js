import { createSuite, assert, loadKnowledge } from './test-harness.js';
import { InferenceEngine, combineCF } from '../js/InferenceEngine.js';
import { Explainability } from '../js/Explainability.js';
import { AcademicAdvisor } from '../js/AcademicAdvisor.js';
import { BilingualAdvisor } from '../js/BilingualAdvisor.js';
import { AFrameController } from '../js/AFrameController.js';

export async function runRulesTests() {
  const data = await loadKnowledge();
  const { kb, regulations } = data;
  const engine = new InferenceEngine(kb, regulations);
  const explain = new Explainability({ kb, regulations });
  const advisor = AcademicAdvisor.fromData(data);
  const suite = createSuite('Rules / expert-system tests');
  const ids = (list) => list.map((r) => r.id);

  const profile = { completedCourses: ['COM 211', 'MAT 211'], feeCleared: true, registrationOpen: true, prerequisiteWaiver: false, currentSemester: 1, currentSemesterCredits: 15, gpa: 2.6 };

  suite.test('knowledge base has at least 25 rules and validates without errors', () => {
    assert.ok(engine.rules.length >= 25, `rules: ${engine.rules.length}`);
    assert.deepEqual(engine.validationReport.errors, []);
  });
  suite.test('combineCF follows MYCIN formulas', () => {
    assert.approx(combineCF(0.6, 0.5), 0.8, 1e-9);
    assert.approx(combineCF(-0.6, -0.5), -0.8, 1e-9);
    assert.approx(combineCF(0.6, -0.4), 0.3333, 1e-3);
  });
  suite.test('S1 backward chaining: registration eligible, sub-goal credit load proved first', () => {
    const r = engine.infer('registration_eligible', { prerequisites_met: true, fee_cleared: true, registration_window_open: true, unit_offered: true, semester_credit_total: 18 });
    assert.equal(r.status, 'decided'); assert.equal(r.value, true);
    assert.approx(r.certainty, 0.855, 0.01);
    const order = ids(r.ruleChain);
    assert.ok(order.indexOf('R08') < order.indexOf('R07'), 'R08 must fire before R07');
  });
  suite.test('S2 unpaid fees: negative-CF rule concludes ineligible', () => {
    const r = engine.infer('registration_eligible', { prerequisites_met: true, fee_cleared: false, registration_window_open: true, unit_offered: true, semester_credit_total: 18 });
    assert.equal(r.value, false); assert.includes(ids(r.matchedRules), 'R03');
  });
  suite.test('S3 conflict: waiver (priority 80) overrides missing prerequisites (priority 70)', () => {
    const r = engine.infer('registration_eligible', { prerequisites_met: false, prerequisite_waiver: true, fee_cleared: true, registration_window_open: true, unit_offered: true, semester_credit_total: 18 });
    assert.equal(r.value, true);
    assert.equal(r.conflicts[0].decidedBy, 'priority');
    assert.ok(r.certainty < 0.7, 'winner certainty should be discounted by the conflict');
  });
  suite.test('S4 special vs retake: special exam wins by priority', () => {
    const r = engine.infer('exam_route', { exam_mark_pct: 30, attempt_number: 1, missed_exam: true, valid_reason: true, documented_evidence: true, days_since_exam: 5, retake_count: 0 });
    assert.equal(r.value, 'special');
    const conflict = r.conflicts.find((c) => c.fact === 'exam_route');
    assert.equal(conflict.decidedBy, 'priority');
    assert.ok(conflict.candidates.some((c) => c.value === 'retake'), 'retake must be a losing candidate');
  });
  suite.test('S5 special exam without evidence falls back to retake (no conflict)', () => {
    const r = engine.infer('exam_route', { exam_mark_pct: 30, attempt_number: 1, missed_exam: true, valid_reason: true, documented_evidence: false, days_since_exam: 5, retake_count: 0 });
    assert.equal(r.value, 'retake');
  });
  suite.test('S6 marginal fail on first attempt → supplementary eligible', () => {
    const r = engine.infer('supplementary_eligible', { exam_mark_pct: 38, attempt_number: 1 });
    assert.equal(r.value, true); assert.includes(ids(r.matchedRules), 'R12');
  });
  suite.test('S7 missing facts: engine refuses to decide and asks questions', () => {
    const r = engine.infer('supplementary_eligible', {});
    assert.ok(r.status !== 'decided'); assert.equal(r.value, undefined);
    assert.ok(r.missingFacts.some((m) => m.fact === 'exam_mark_pct' && m.question.length > 0));
  });
  suite.test('S8 unknown policy parameter: result is not decided and names the gap', () => {
    const partial = { ...regulations, parameters: { ...regulations.parameters } };
    delete partial.parameters.pass_mark;
    const r = new InferenceEngine(kb, partial).infer('supplementary_eligible', { exam_mark_pct: 38, attempt_number: 1 });
    assert.ok(r.status !== 'decided'); assert.includes(r.unknownPolicies, 'pass_mark');
  });
  suite.test('S9 tie between equally strong rules stays uncertain', () => {
    const mini = (cfFalse) => ({
      meta: {}, conflictGroups: { G: { strategy: ['priority', 'specificity', 'certainty'], tieMargin: 0.05 } }, factDefinitions: {},
      rules: [
        { id: 'X1', name: 'X1', if: [{ fact: 'a', op: '==', value: true }], then: { fact: 'out', value: true }, cf: 0.8, priority: 50, conflictGroup: 'G', policyRef: 'P1' },
        { id: 'X2', name: 'X2', if: [{ fact: 'a', op: '==', value: true }], then: { fact: 'out', value: false }, cf: cfFalse, priority: 50, conflictGroup: 'G', policyRef: 'P2' },
      ],
    });
    const tie = new InferenceEngine(mini(0.78), { parameters: {}, clauses: [] }).infer('out', { a: true });
    assert.equal(tie.status, 'uncertain'); assert.equal(tie.conflicts[0].decidedBy, 'tie');
    const byCertainty = new InferenceEngine(mini(0.4), { parameters: {}, clauses: [] }).infer('out', { a: true });
    assert.equal(byCertainty.value, true); assert.equal(byCertainty.conflicts[0].decidedBy, 'certainty');
  });
  suite.test('S10 negative CF rule is converted to opposite value (leave in first semester)', () => {
    const r = engine.infer('leave_eligible', { semesters_completed: 0, leave_reason_valid: true, leave_duration_semesters: 1, medical_grounds: false });
    assert.equal(r.value, false); assert.includes(ids(r.matchedRules), 'R36');
  });
  suite.test('S11 early leave on medical grounds beats the negative rule', () => {
    const r = engine.infer('leave_eligible', { semesters_completed: 0, leave_reason_valid: true, leave_duration_semesters: 1, medical_grounds: true });
    assert.equal(r.value, true); assert.equal(r.conflicts[0].decidedBy, 'priority');
  });
  suite.test('S12 credit transfer: all criteria vs unit too old', () => {
    const base = { source_institution_recognised: true, transcript_provided: true, transfer_grade_pct: 65, transfer_credit_pct: 20 };
    assert.equal(engine.infer('credit_transfer_eligible', { ...base, course_age_years: 3 }).value, true);
    const old = engine.infer('credit_transfer_eligible', { ...base, course_age_years: 8 });
    assert.equal(old.value, false); assert.includes(ids(old.matchedRules), 'R42');
  });
  suite.test('S13 progression: probation, then discontinuation review wins by priority', () => {
    assert.equal(engine.infer('progression_status', { gpa: 1.5, outstanding_failed_units: 1, consecutive_probation_semesters: 0 }).value, 'academic_probation');
    assert.equal(engine.infer('progression_status', { gpa: 0.8, outstanding_failed_units: 0, consecutive_probation_semesters: 2 }).value, 'discontinuation_review');
  });
  suite.test('S14 provisional: higher-priority special-exam rule still pending', () => {
    const r = engine.infer('exam_route', { exam_mark_pct: 38, attempt_number: 1, retake_count: 0 });
    assert.equal(r.status, 'provisional'); assert.equal(r.value, 'supplementary');
    assert.ok(r.missingFacts.some((m) => m.fact === 'missed_exam'));
  });
  suite.test('Explainability: HOW lists steps, WHY mentions conflict resolution', () => {
    const r = engine.infer('exam_route', { exam_mark_pct: 30, attempt_number: 1, missed_exam: true, valid_reason: true, documented_evidence: true, days_since_exam: 5, retake_count: 0 });
    const how = explain.explainHow(r, { goal: kb.goals.exam_route_advice });
    const why = explain.explainWhy(r, { goal: kb.goals.exam_route_advice });
    assert.ok(how.includes('Step 1') && how.includes('R29'));
    assert.ok(why.includes('priority'));
  });
  suite.test('Explainability: unknown clause is flagged, never invented', () => {
    const ref = explain.getPolicyReferences(['ILL-NOPE'])[0];
    assert.equal(ref.missing, true); assert.equal(ref.verified, false);
  });
  suite.test('Explainability: uncertainty message names the missing information', () => {
    const r = engine.infer('supplementary_eligible', {});
    assert.ok(explain.uncertaintyMessage(r, kb.goals.supplementary_exam).includes('Unit mark'));
  });
  suite.test('3D HUD summarizes the course, prerequisites and advising decision', () => {
    const controller = new AFrameController({ scene: null });
    const r = advisor.answerStudentQuestion('Can I register for COM 316?', profile);
    const hud = controller.formatHudText(r);
    assert.includes(hud, 'COURSE: COM 316');
    assert.includes(hud, 'PREREQUISITES:');
    assert.includes(hud, 'DECISION:');
  });
  // ---------- end-to-end through the AcademicAdvisor API
  suite.test('E2E result has every field the frontend expects', () => {
    const r = advisor.answerStudentQuestion('Can I register for COM 316?', profile);
    ['answer', 'intent', 'eligible', 'decisionStatus', 'confidence', 'certaintyFactor', 'extractedFacts', 'matchedRules', 'ruleChain', 'explanation', 'whyExplanation', 'howExplanation', 'policyReferences', 'prerequisites', 'suggestions', 'visualizationData'].forEach((k) => assert.ok(k in r, `missing field ${k}`));
  });
  suite.test('E2E eligible registration', () => {
    const r = advisor.answerStudentQuestion('Can I register for COM 316?', profile);
    assert.equal(r.decisionStatus, 'eligible'); assert.equal(r.eligible, true);
  });
  suite.test('E2E text overrides profile: "I have not paid fees" → ineligible', () => {
    const r = advisor.answerStudentQuestion('Can I register COM 316? I have not paid fees', profile);
    assert.equal(r.decisionStatus, 'ineligible');
    assert.equal(r.extractedFacts.fee_cleared.value, false);
    assert.ok(r.policyReferences.some((p) => p.id === 'ILL-REG-3'));
  });
  suite.test('E2E missing prerequisites listed', () => {
    const r = advisor.answerStudentQuestion('Can I register for COM 316?', { ...profile, completedCourses: [] });
    assert.equal(r.decisionStatus, 'ineligible');
    assert.ok(r.prerequisites.every((p) => p.completed === false));
  });
  suite.test('E2E missing course code asks a clarifying question', () => {
    const r = advisor.answerStudentQuestion('Can I register for this unit?', profile);
    assert.equal(r.decisionStatus, 'uncertain'); assert.ok(r.suggestions.length > 0);
  });
  suite.test('E2E gibberish is uncertain, not guessed', () => {
    const r = advisor.answerStudentQuestion('asdf qwerty zxcv', profile);
    assert.equal(r.decisionStatus, 'uncertain'); assert.equal(r.intent, 'unknown');
  });
  suite.test('E2E special exam from a natural-language story', () => {
    const r = advisor.answerStudentQuestion('I missed my exam 5 days ago because I was sick and I have a hospital letter, can I get a special exam?', {});
    assert.equal(r.intent, 'special_exam'); assert.equal(r.decisionStatus, 'eligible');
  });
  suite.test('E2E exam-route advice resolves special vs retake', () => {
    const r = advisor.answerStudentQuestion('I failed COM 316 with 30%. I missed the exam because I was sick, I have a hospital letter. It was 4 days ago. Special exam or retake?', { attemptNumber: 1, retakeCount: 0 }, {}, { intentOverride: 'exam_route_advice' });
    assert.equal(r.outcome.value, 'special'); assert.ok(r.conflicts.length >= 1);
  });
  suite.test('E2E unknown policy parameter gives an uncertain answer', () => {
    const partial = { ...regulations, parameters: { ...regulations.parameters } };
    delete partial.parameters.pass_mark;
    const a = AcademicAdvisor.fromData({ ...data, regulations: partial });
    const r = a.answerStudentQuestion('I got 38% can I do a supplementary exam? It is my first attempt.', {});
    assert.equal(r.decisionStatus, 'uncertain'); assert.includes(r.unknownPolicies, 'pass_mark');
  });
  suite.test('E2E insufficient evidence asks for the mark', () => {
    const r = advisor.answerStudentQuestion('Can I do supplementary?', {});
    assert.equal(r.decisionStatus, 'uncertain'); assert.ok(r.suggestions.some((s) => /mark/i.test(s)));
  });
  suite.test('E2E prerequisite information includes the full tree', () => {
    const r = advisor.answerStudentQuestion('What are the prerequisites for COM 316?', {});
    assert.equal(r.decisionStatus, 'information');
    assert.includes(r.visualizationData.highlightNodes, 'COM 112');
    assert.ok(r.prerequisites.some((p) => p.code === 'COM 211'));
  });
  suite.test('credit-transfer guidance is procedural and explicitly unverified', () => {
    const r = advisor.answerStudentQuestion('How can I transfer credits from another university?', {});
    assert.equal(r.intent, 'credit_transfer_guidance');
    assert.equal(r.decisionStatus, 'information');
    assert.ok(r.policyReferences.length > 0);
    assert.ok(r.policyReferences.every((ref) => ref.verified === false));
    assert.ok(/minimum grade|maximum transferable credits/i.test(r.answer));
    assert.ok(/TO BE CONFIRMED/.test(r.answer));
  });
  suite.test('academic-leave guidance cites the official form listing without inventing rules', () => {
    const r = advisor.answerStudentQuestion('How do I apply for academic leave?', {});
    assert.equal(r.intent, 'academic_leave_guidance');
    assert.ok(r.policyReferences.some((ref) => ref.handbookReference === 'https://karu.ac.ke/featured-downloads/'));
    assert.ok(/not verified|not confirmed|TO BE CONFIRMED/i.test(r.answer));
  });
  suite.test('supplementary guidance distinguishes the historical notice from current rules', () => {
    const r = advisor.answerStudentQuestion('What happens if I fail my supplementary exam?', {});
    assert.equal(r.intent, 'supplementary_guidance');
    assert.ok(/2024\/2025/.test(r.answer));
    assert.ok(/current|confirmed|verified/i.test(r.answer));
    assert.equal(r.decisionStatus, 'information');
  });
  suite.test('Kiswahili policy guidance keeps language, certainty and references', () => {
    const localized = new BilingualAdvisor(advisor);
    const r = localized.answerStudentQuestion('Ninaombaje likizo ya masomo?', {});
    assert.equal(r.intent, 'academic_leave_guidance');
    assert.equal(r.responseLanguage, 'sw');
    assert.ok(/Academic Registry/.test(r.answer));
    assert.ok(r.policyReferences.length > 0);
    assert.ok(typeof r.confidence === 'number');
  });
  suite.test('eligibility result retains target course and node statuses for visualization', () => {
    const r = advisor.answerStudentQuestion('Can I register for COM 316?', profile);
    assert.equal(r.decisionStatus, 'eligible');
    assert.equal(r.visualizationData.targetCourse, 'COM 316');
    assert.equal(r.visualizationData.nodeStatuses['COM 316'], 'target');
  });
  suite.test('E2E progression: low GPA → probation', () => {
    const r = advisor.answerStudentQuestion('Can I proceed to next year? My GPA is 1.5', { outstandingFailedUnits: 1, consecutiveProbationSemesters: 0 });
    assert.equal(r.outcome.value, 'academic_probation'); assert.equal(r.decisionStatus, 'ineligible');
  });
  suite.test('E2E academic-leave guidance gives explicit information and is not fabricated', () => {
    const r = advisor.answerStudentQuestion('How do I apply for academic leave?', {});
    assert.equal(r.intent, 'academic_leave_guidance');
    assert.equal(r.decisionStatus, 'information');
    assert.ok(r.policyReferences.some((ref) => ref.verified === false));
  });
  suite.test('E2E unsupported regulation question remains uncertain', () => {
    const r = advisor.answerStudentQuestion('How much does a doctorate dissertation cost in the Academic Registry?', {});
    assert.equal(r.intent, 'unknown');
    assert.equal(r.decisionStatus, 'uncertain');
  });
  suite.test('Advisor survives missing knowledge files', async () => {
    const a = await AcademicAdvisor.create({ basePath: './does-not-exist/', fetchImpl: async () => ({ ok: false, status: 404 }) });
    const r = a.answerStudentQuestion('Can I register for COM 316?', {});
    assert.equal(r.decisionStatus, 'uncertain'); assert.ok(a.getLoadWarnings().length > 0);
    const status = a.getKnowledgeStatus();
    assert.equal(status.ok, false);
    assert.deepEqual(status.failedFiles.sort(), ['courses.json', 'intents.json', 'kb.json', 'regulations.json']);
    assert.ok(status.warnings.length > 0);
  });
  return suite.run();
}