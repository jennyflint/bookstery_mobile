<script setup lang="ts">
import { computed } from 'vue';
import { HIGHLIGHT_COLORS } from '../../types/highlight';
import type { HighlightRecord } from '../../types/highlight';

const props = defineProps<{
  highlight: HighlightRecord;
}>();

const emit = defineEmits<{
  (e: 'open', highlight: HighlightRecord): void;
}>();

const noteText = computed<string>(() => props.highlight.note?.trim() ?? '');

const noteStyle = computed<Record<string, string>>(() => {
  const colors = HIGHLIGHT_COLORS[props.highlight.color] ?? HIGHLIGHT_COLORS.yellow;
  return {
    backgroundColor: colors.bg,
    borderLeftColor: colors.border,
  };
});
</script>

<template>
  <!--
    The note text is painted by ::before from data-note, so it never becomes part of the
    paragraph text: selection offsets, TTS and copied text keep the original book text.
  -->
  <span
    v-if="noteText"
    role="note"
    data-testid="reader-inline-note"
    :data-note="noteText"
    :aria-label="noteText"
    :data-note-for="highlight.id"
    class="block my-1.5 px-2.5 py-1.5 rounded border-l-[3px] text-[0.85em] leading-snug not-italic font-normal text-left indent-0 whitespace-pre-wrap break-words text-zinc-800 cursor-pointer select-none reader-inline-note"
    :style="noteStyle"
    @click.stop="emit('open', highlight)"
  />
</template>

<style scoped>
.reader-inline-note::before {
  content: '\270E\00a0' attr(data-note);
}
</style>
