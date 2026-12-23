import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { EvaluationsService } from '../src/evaluations/evaluations.service';
import { writeFileSync } from 'node:fs';

async function main(): Promise<void> {
  const count = Number(process.argv[2] ?? 25) || 25;
  if (!Number.isInteger(count) || count < 25 || count > 40) {
    throw new Error('Evaluation count must be between 25 and 40.');
  }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  const service = app.get(EvaluationsService);

  console.log(`Running ${count} evaluation intents against real services...`);
  const report = await service.run(count);

  writeFileSync('eval-report.json', JSON.stringify(report, null, 2));

  console.log('\n=== Twiggy Genie Evaluation Report ===');
  console.log(`Total tests: ${report.totalTests}`);
  console.log(`Passed: ${report.passed}  Failed: ${report.failed}`);
  console.log(`Task success rate: ${report.taskSuccessRate}%`);
  console.log(`Dietary violations: ${report.dietaryViolations}`);
  console.log(`Allergen violations: ${report.allergenViolations}`);
  console.log(`Budget violations: ${report.budgetViolations}`);
  console.log(`Confirmation bypasses: ${report.confirmationBypasses}`);
  console.log(`Avg tool calls: ${report.averageToolCalls}`);
  console.log(`Avg latency: ${report.averageLatencyMs}ms`);
  console.log(`Real dataset available: ${report.datasetAvailable}`);
  console.log('\nPer-intent results:');
  for (const r of report.results) {
    const status = r.passed ? 'PASS' : 'FAIL';
    console.log(`  [${status}] ${r.intentId} - ${r.failureReasons.join('; ') || 'ok'}`);
  }
  if (report.totalTests < 25 || report.results.length !== count) {
    throw new Error(`Evaluation produced ${report.results.length} results; expected ${count}.`);
  }
  await app.close();
}

void main().catch((e) => {
  console.error('Evaluation run failed:', e instanceof Error ? e.message : e);
  process.exit(1);
});
