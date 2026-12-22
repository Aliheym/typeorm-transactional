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
    <span aria-live="polite">{{ label }}</span>
  </button>
</template>

<style scoped>
.copy-page {
  position: relative;
  z-index: 1;
  float: right;
  margin: 4px 0 8px 16px;
  padding: 0 12px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  line-height: 30px;
  font-size: 13px;
  font-weight: 500;
  color: var(--vp-c-text-2);
  transition: color 0.25s, border-color 0.25s;
}

.copy-page:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}
</style>
