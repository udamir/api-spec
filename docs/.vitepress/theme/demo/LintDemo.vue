<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from "vue"
import { withBase } from "vitepress"
import { lintDocument, type Result } from "@api-spec/lint/embed"
import rulesData from "../../generated/rules.json"
import { createEditor, type DemoEditor } from "./editor.ts"
import { hostDocument } from "./host.ts"
import { PRESETS, SAMPLES, type Sample } from "./samples.ts"

const DEBOUNCE_MS = 300
const SEVERITY = ["error", "warn", "info", "hint"] as const
const RULE_IDS: ReadonlySet<string> = new Set(rulesData.rules.map((rule) => rule.id))

const host = ref<HTMLElement>()
const sample = shallowRef<Sample>(SAMPLES[0] as Sample)
const preset = ref(PRESETS[0] as string)
const results = shallowRef<readonly Result[]>([])
const failure = ref<string>()
const running = ref(false)
const selected = ref(-1)

let editor: DemoEditor | undefined
let text = sample.value.text
let timer: ReturnType<typeof setTimeout> | undefined
let controller: AbortController | undefined

const counts = (list: readonly Result[]): Record<string, number> => {
  const out: Record<string, number> = { error: 0, warn: 0, info: 0, hint: 0 }
  for (const result of list) out[SEVERITY[result.severity]] = (out[SEVERITY[result.severity]] ?? 0) + 1
  return out
}

const lint = async (): Promise<void> => {
  controller?.abort()
  const current = new AbortController()
  controller = current
  running.value = true
  try {
    const report = await lintDocument(hostDocument(text, sample.value.source), {
      ruleset: preset.value,
      signal: current.signal,
    })
    if (current.signal.aborted) return
    results.value = report.results
    failure.value = undefined
    selected.value = -1
    editor?.show(report.results)
  } catch (error) {
    if (current.signal.aborted) return
    results.value = []
    failure.value = error instanceof Error ? error.message : String(error)
    editor?.show([])
  } finally {
    if (controller === current) running.value = false
  }
}

const schedule = (): void => {
  clearTimeout(timer)
  timer = setTimeout(() => void lint(), DEBOUNCE_MS)
}

const pickSample = (next: Sample): void => {
  if (next === sample.value) return
  sample.value = next
  text = next.text
  editor?.load(next.text, next.language)
  clearTimeout(timer)
  void lint()
}

const pickPreset = (next: string): void => {
  if (next === preset.value) return
  preset.value = next
  void lint()
}

const reveal = (index: number): void => {
  const result = results.value[index]
  if (result === undefined) return
  selected.value = index
  editor?.reveal(result)
}

const ruleLink = (code: string): string | undefined => (RULE_IDS.has(code) ? withBase(`/lint/rules/${code}`) : undefined)

const where = (result: Result): string => `${result.range.start.line + 1}:${result.range.start.character + 1}`

onMounted(() => {
  if (host.value === undefined) return
  editor = createEditor(host.value, text, sample.value.language, (next) => {
    text = next
    schedule()
  })
  void lint()
})

onBeforeUnmount(() => {
  clearTimeout(timer)
  controller?.abort()
  editor?.destroy()
})
</script>

<template>
  <div class="lint-demo">
    <div class="lint-demo__bar">
      <div class="lint-demo__group" role="radiogroup" aria-label="Document">
        <button
          v-for="item in SAMPLES"
          :key="item.id"
          type="button"
          role="radio"
          :aria-checked="item === sample"
          :class="['lint-demo__chip', { 'is-active': item === sample }]"
          :data-sample="item.id"
          @click="pickSample(item)"
        >
          {{ item.label }}
        </button>
      </div>
      <div class="lint-demo__group" role="radiogroup" aria-label="Preset">
        <button
          v-for="item in PRESETS"
          :key="item"
          type="button"
          role="radio"
          :aria-checked="item === preset"
          :class="['lint-demo__chip', { 'is-active': item === preset }]"
          :data-preset="item"
          @click="pickPreset(item)"
        >
          {{ item }}
        </button>
      </div>
    </div>
    <div class="lint-demo__panes">
      <div class="lint-demo__editor">
        <div class="lint-demo__file">{{ sample.source }}</div>
        <div ref="host" class="lint-demo__host" />
      </div>
      <div class="lint-demo__results" :aria-busy="running">
        <div class="lint-demo__summary">
          <span v-for="(count, name) in counts(results)" :key="name" :class="['lint-demo__count', `sev-${name}`]">
            <span class="lint-demo__dot" />{{ count }} {{ name }}
          </span>
        </div>
        <p v-if="failure" class="lint-demo__failure">{{ failure }}</p>
        <p v-else-if="results.length === 0 && !running" class="lint-demo__empty">No problems</p>
        <ol class="lint-demo__list">
          <li
            v-for="(result, index) in results"
            :key="index"
            :class="['lint-demo__result', `sev-${SEVERITY[result.severity]}`, { 'is-selected': index === selected }]"
            tabindex="0"
            @click="reveal(index)"
            @keydown.enter.prevent="reveal(index)"
          >
            <div class="lint-demo__head">
              <span class="lint-demo__severity"><span class="lint-demo__dot" />{{ SEVERITY[result.severity] }}</span>
              <a v-if="ruleLink(result.code)" class="lint-demo__code" :href="ruleLink(result.code)" @click.stop>{{ result.code }}</a>
              <span v-else class="lint-demo__code">{{ result.code }}</span>
              <span class="lint-demo__where">{{ where(result) }}</span>
            </div>
            <div class="lint-demo__message">{{ result.message }}</div>
            <code class="lint-demo__pointer">{{ result.pointer === "" ? "/" : result.pointer }}</code>
          </li>
        </ol>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lint-demo {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 16px;
}
.lint-demo__bar {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
}
.lint-demo__group {
  display: inline-flex;
  flex-wrap: wrap;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  overflow: hidden;
}
.lint-demo__chip {
  padding: 5px 12px;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg);
  border-right: 1px solid var(--vp-c-divider);
  transition: color 0.2s, background-color 0.2s;
}
.lint-demo__chip:last-child {
  border-right: none;
}
.lint-demo__chip:hover {
  color: var(--vp-c-text-1);
  background: var(--vp-c-default-soft);
}
.lint-demo__chip:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: -2px;
}
.lint-demo__chip.is-active {
  color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}
.lint-demo__panes {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  gap: 12px;
  height: min(72vh, 760px);
  min-height: 420px;
}
@media (max-width: 860px) {
  .lint-demo__panes {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
  }
  .lint-demo__host {
    height: 420px;
  }
}
.lint-demo__editor,
.lint-demo__results {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  overflow: hidden;
  background: var(--vp-c-bg);
}
.lint-demo__file {
  padding: 6px 12px;
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border-bottom: 1px solid var(--vp-c-divider);
}
.lint-demo__host {
  flex: 1;
  min-height: 0;
}
.lint-demo__host :deep(.cm-editor) {
  height: 100%;
}
.lint-demo__summary {
  display: flex;
  gap: 14px;
  padding: 6px 12px;
  font-size: 12px;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border-bottom: 1px solid var(--vp-c-divider);
}
.lint-demo__count {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.lint-demo__dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--sev-color);
}
.sev-error {
  --sev-color: var(--vp-c-danger-1);
}
.sev-warn {
  --sev-color: var(--vp-c-warning-1);
}
.sev-info {
  --sev-color: var(--vp-c-tip-1);
}
.sev-hint {
  --sev-color: var(--vp-c-text-3);
}
.lint-demo__failure,
.lint-demo__empty {
  margin: 0;
  padding: 16px 12px;
  font-size: 14px;
  color: var(--vp-c-text-2);
}
.lint-demo__failure {
  color: var(--vp-c-danger-1);
}
.lint-demo__list {
  flex: 1;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}
.lint-demo__result {
  margin: 0;
  padding: 10px 12px;
  border-bottom: 1px solid var(--vp-c-divider);
  border-left: 3px solid transparent;
  cursor: pointer;
}
.lint-demo__result:hover {
  background: var(--vp-c-default-soft);
}
.lint-demo__result:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: -2px;
}
.lint-demo__result.is-selected {
  background: var(--vp-c-default-soft);
  border-left-color: var(--sev-color);
}
.lint-demo__head {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
}
.lint-demo__severity {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 46px;
  color: var(--vp-c-text-2);
}
.lint-demo__code {
  font-family: var(--vp-font-family-mono);
  font-weight: 600;
  color: var(--vp-c-text-1);
}
a.lint-demo__code {
  color: var(--vp-c-brand-1);
  text-decoration: none;
}
a.lint-demo__code:hover {
  text-decoration: underline;
}
.lint-demo__where {
  margin-left: auto;
  font-family: var(--vp-font-family-mono);
  color: var(--vp-c-text-3);
}
.lint-demo__message {
  margin-top: 4px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--vp-c-text-1);
}
.lint-demo__pointer {
  display: block;
  margin-top: 4px;
  padding: 0;
  font-size: 12px;
  color: var(--vp-c-text-3);
  background: none;
  overflow-wrap: anywhere;
}
</style>
