<script setup lang="ts">
/**
 * BookCardSkeleton component.
 * Displays an animated pulse placeholder mimicking BookCard structure during loading.
 */
</script>

<template>
  <div
    data-testid="book-card-skeleton"
    class="relative flex animate-pulse flex-col"
  >
    <!-- Book cover placeholder -->
    <div class="mb-[2px] mr-[5px] aspect-[2/3] rounded-l-[3px] rounded-r-md bg-zinc-200/80"></div>

    <!-- Title and meta placeholders -->
    <div class="mt-2 space-y-1.5 px-0.5">
      <div class="h-3.5 w-5/6 rounded bg-zinc-200"></div>
      <div class="h-3 w-1/2 rounded bg-zinc-200/70"></div>
    </div>
  </div>
</template>
