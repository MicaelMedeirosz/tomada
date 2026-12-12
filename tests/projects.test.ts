import assert from "node:assert/strict";
import { test } from "node:test";
import { demoCreative, exampleBrief } from "../lib/creative";
import { newProject, projectSchema, projectStatus, sameBrief } from "../lib/projects";

test("um rascunho e o roteiro gerado reabrem com a etapa e os dados preservados", () => {
  const project = newProject("7b90d654-ee9a-4fcd-a26c-02a911acb795", 1000);
  assert.equal(projectStatus(project).kind, "draft");
  const generated = { brief: { ...exampleBrief }, result: { mode: "demo" as const, creative: demoCreative(exampleBrief) } };
  const restored = projectSchema.parse(JSON.parse(JSON.stringify({ ...project, brief: { ...exampleBrief, business: exampleBrief.business + " " }, generated, step: "teleprompter" })));
  assert.equal(restored.step, "teleprompter");
  assert.ok(sameBrief(restored.generated?.brief, restored.brief));
  assert.deepEqual(restored.generated?.result.creative, generated.result.creative);
  assert.equal(projectStatus(restored).label, "Aguardando gravação");
});
