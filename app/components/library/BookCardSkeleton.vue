<script setup lang="ts">
/**
 * BookCardSkeleton component.
 * Displays an animated pulse placeholder mimicking BookCard structure during loading.
 */
</script>

<template>
  <div
    data-testid="book-card-skeleton"
    class="app-card relative flex animate-pulse flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm"
  >
    <!-- Top row: Format badge and action buttons skeleton -->
    <div class="flex items-start justify-between gap-2">
      <div class="h-5 w-10 rounded border border-zinc-200 bg-zinc-200/80"></div>
      <div class="flex items-center gap-1">
        <div class="h-6 w-6 rounded-lg bg-zinc-100"></div>
        <div class="h-6 w-6 rounded-lg bg-zinc-100"></div>
      </div>
    </div>

    <!-- Title placeholder -->
    <div class="mt-2 space-y-1.5">
      <div class="h-4 w-5/6 rounded bg-zinc-200"></div>
      <div class="h-4 w-3/5 rounded bg-zinc-200"></div>
    </div>

    <!-- Book cover placeholder -->
    <div
      class="my-3 flex h-44 w-full items-center justify-center rounded-xl border border-zinc-100 bg-zinc-100"
    >
      <svg
        class="h-8 w-8 text-zinc-300"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
      >
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="1.5"
          d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"
        />
      </svg>
    </div>

    <!-- Author placeholder -->
    <div class="my-1">
      <div class="h-3 w-1/2 rounded bg-zinc-200/80"></div>
    </div>

    <!-- Progress bar placeholder -->
    <div class="mt-auto space-y-1.5 pt-2">
      <div class="flex items-center justify-between">
        <div class="h-2.5 w-12 rounded bg-zinc-200/70"></div>
        <div class="h-2.5 w-8 rounded bg-zinc-200/70"></div>
      </div>
      <div class="h-1.5 w-full rounded-full bg-zinc-200"></div>
    </div>
  </div>
</template>
