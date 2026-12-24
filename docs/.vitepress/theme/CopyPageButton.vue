<script setup lang="ts">
import { useData, withBase } from 'vitepress';
import { ref } from 'vue';

const LABEL_RESET_MS = 2000;

const { page } = useData();
const label = ref('Copy page');

async function fetchMarkdown() {
  const response = await fetch(withBase(`/${page.value.relativePath}`));

  if (!response.ok) {
    throw new Error(`Could not load the page: ${response.status}`);
  }

  return new Blob([await response.text()], { type: 'text/plain' });
}

async function copyPage() {
  try {
    // Awaiting the text first would make Safari refuse: it only allows copying right after a click.
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': fetchMarkdown() })]);
    label.value = 'Copied';
  } catch {
    label.value = "Couldn't copy";
  }

  setTimeout(() => {
    label.value = 'Copy page';
  }, LABEL_RESET_MS);
}
</script>

<template>
  <button type="button" class="copy-page" title="Copy this page as Markdown" @click="copyPage">
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="9" y="9" width="12" height="12" rx="2.5" />
      <path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" />
    </svg>
    <span aria-live="polite">{{ label }}</span>
  </button>
</template>

<style scoped>
.copy-page {
  position: relative;
  z-index: 1;
  float: right;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 4px -8px 0 16px;
  padding: 6px 8px;
  border-radius: 6px;
  line-height: 20px;
  font-size: 13px;
  font-weight: 500;
  color: var(--vp-c-text-2);
  transition: color 0.25s, background-color 0.25s;
}

.copy-page:hover {
  background-color: var(--vp-c-default-soft);
  color: var(--vp-c-text-1);
}

svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
