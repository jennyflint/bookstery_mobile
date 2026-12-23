<script setup lang="ts">
import { useRouter } from 'vue-router';
import mascotUrl from '../assets/images/mascot.webp';
import LanguageSwitcher from '../components/common/LanguageSwitcher.vue';
import { useAndroidBackButton, BACK_PRIORITY } from '../composables/useAndroidBackButton';

/** Texts live in the `chatGuide` section of the locale files, under these keys. */
const STEPS = ['signIn', 'openMenu', 'convert', 'model', 'format', 'wait'];
const QUESTIONS = ['noButton', 'whichBooks', 'howLong', 'failed', 'whereFile', 'privacy'];
const DEMO_MESSAGES = [
  { key: 'map', speaker: 'krayolla', isOwn: false },
  { key: 'river', speaker: 'jenny', isOwn: false },
  { key: 'rule', speaker: 'dark', isOwn: true },
];

const { t } = useI18n();
const router = useRouter();
const { registerBackHandler } = useAndroidBackButton();

const goBack = async (): Promise<void> => {
  await router.replace('/conversions');
};

registerBackHandler(async () => {
  await goBack();
  return true;
}, BACK_PRIORITY.ROUTE);
</script>

<template>
  <div class="guide">
    <header class="top">
      <button
        type="button"
        data-testid="guide-back"
        class="back"
        :aria-label="t('chatGuide.back')"
        @click="goBack"
      >
        <svg
          width="22"
          height="22"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2.5"
            d="M15 19l-7-7 7-7"
          />
        </svg>
      </button>
      <p class="logo">Book<span>stery</span></p>
      <LanguageSwitcher />
    </header>

    <main class="wrap">
      <section class="hero">
        <img
          :src="mascotUrl"
          width="652"
          height="708"
          alt=""
        />
        <h1>
          {{ t('chatGuide.title') }} <mark>{{ t('chatGuide.titleMark') }}</mark>
        </h1>
        <p class="lead">{{ t('chatGuide.lead') }}</p>
      </section>

      <section>
        <h2>{{ t('chatGuide.demoTitle') }}</h2>
        <div class="chatbook">
          <p class="chapter">{{ t('chatGuide.demoChapter') }}</p>
          <div
            v-for="message in DEMO_MESSAGES"
            :key="message.key"
            class="msg"
            :class="[message.speaker, { own: message.isOwn }]"
          >
            <span
              class="avatar"
              aria-hidden="true"
            >
              {{ t(`chatGuide.speakers.${message.speaker}`).charAt(0) }}
            </span>
            <div class="column">
              <p class="who">{{ t(`chatGuide.speakers.${message.speaker}`) }}</p>
              <p class="bubble">{{ t(`chatGuide.demo.${message.key}`) }}</p>
            </div>
          </div>
        </div>
      </section>

      <section>
        <h2>{{ t('chatGuide.stepsTitle') }}</h2>
        <p class="sub">{{ t('chatGuide.stepsLead') }}</p>
        <ol class="steps">
          <li
            v-for="step in STEPS"
            :key="step"
            class="sticky-note"
          >
            <h3>{{ t(`chatGuide.steps.${step}.title`) }}</h3>
            <p>{{ t(`chatGuide.steps.${step}.text`) }}</p>
          </li>
        </ol>
      </section>

      <section>
        <h2>{{ t('chatGuide.faqTitle') }}</h2>
        <details
          v-for="question in QUESTIONS"
          :key="question"
        >
          <summary>{{ t(`chatGuide.faq.${question}.question`) }}</summary>
          <p>{{ t(`chatGuide.faq.${question}.answer`) }}</p>
        </details>
      </section>

      <section class="final">
        <div class="sticky-note">
          <h2>{{ t('chatGuide.finalTitle') }}</h2>
          <NuxtLink
            to="/"
            replace
            data-testid="guide-to-library"
            class="btn"
          >
            {{ t('chatGuide.toLibrary') }}
          </NuxtLink>
        </div>
      </section>
    </main>
  </div>
</template>

<!-- The notebook look of bookstery.com. Its colours are fixed: the app theme does not apply here. -->
<style scoped>
/* Fonts under SIL OFL, see app/assets/fonts/OFL-*.txt */
@font-face {
  font-family: 'Caveat';
  font-weight: 700;
  font-display: swap;
  src: url('../assets/fonts/caveat-cyrillic.woff2') format('woff2');
  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;
}
@font-face {
  font-family: 'Caveat';
  font-weight: 700;
  font-display: swap;
  src: url('../assets/fonts/caveat-latin.woff2') format('woff2');
  unicode-range: U+0000-00FF, U+02BB-02BC, U+2000-206F, U+2122;
}
@font-face {
  font-family: 'Neucha';
  font-weight: 400;
  font-display: swap;
  src: url('../assets/fonts/neucha-cyrillic.woff2') format('woff2');
  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;
}
@font-face {
  font-family: 'Neucha';
  font-weight: 400;
  font-display: swap;
  src: url('../assets/fonts/neucha-latin.woff2') format('woff2');
  unicode-range: U+0000-00FF, U+02BB-02BC, U+2000-206F, U+2122;
}

.guide {
  --ink: #1c2d5a;
  --ink-soft: #4a5a85;
  --paper: #fdfcf5;
  --grid: rgba(70, 130, 200, 0.16);
  --note: #fff3a3;
  min-height: 100vh;
  padding-bottom: calc(24px + env(safe-area-inset-bottom, 0px));
  font-family: 'Neucha', cursive;
  font-size: 18px;
  line-height: 1.5;
  color: var(--ink);
}
.guide,
.chatbook {
  background-color: var(--paper);
  background-image:
    linear-gradient(var(--grid) 1px, transparent 1px),
    linear-gradient(90deg, var(--grid) 1px, transparent 1px);
  background-size: 24px 24px;
}
h1,
h2,
h3,
.logo,
.who,
.avatar,
.chapter {
  font-family: 'Caveat', cursive;
  font-weight: 700;
  line-height: 1.1;
}

.top {
  position: sticky;
  top: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: calc(10px + env(safe-area-inset-top, 0px)) 16px 10px;
  background: var(--paper);
  border-bottom: 2px dashed #b6c4e0;
}
.back {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  background: #fff;
  border: 2px solid var(--ink);
  border-radius: 48% 52% 46% 54%;
}
.logo {
  flex: 1;
  font-size: 30px;
}
.logo span {
  color: #b7ce4b;
}

.wrap {
  max-width: 640px;
  margin: 0 auto;
  padding: 0 20px;
}
section {
  padding: 22px 0;
}
.hero img {
  width: 150px;
  height: auto;
  margin: 0 auto 10px;
}
h1 {
  margin-bottom: 14px;
  font-size: 44px;
}
h1 mark {
  padding: 0 4px;
  color: inherit;
  background: linear-gradient(transparent 55%, var(--note) 55%);
}
h2 {
  margin-bottom: 10px;
  font-size: 36px;
}
.lead,
.sub {
  color: var(--ink-soft);
}

.chatbook {
  padding: 16px 12px 22px;
  border: 3px solid var(--ink);
  border-radius: 26px 30px 24px 28px;
  box-shadow: 6px 6px 0 rgba(28, 45, 90, 0.14);
}
.chapter {
  padding-bottom: 8px;
  font-size: 24px;
  text-align: center;
  border-bottom: 2px dashed #b6c4e0;
}
.msg {
  --who: #15803d;
  --avatar: #dff5e3;
  display: flex;
  gap: 8px;
  align-items: flex-end;
  margin-top: 18px;
}
.msg.jenny {
  --who: #c0262d;
  --avatar: #ffe1e1;
}
.msg.dark {
  --who: #4c3d8f;
  --avatar: #3a3550;
}
.msg.own {
  flex-direction: row-reverse;
}
.avatar {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 36px;
  height: 36px;
  font-size: 20px;
  background: var(--avatar);
  border: 2px solid var(--ink);
  border-radius: 48% 52% 46% 54%;
}
.msg.dark .avatar {
  color: var(--note);
}
.column {
  max-width: 80%;
}
.who {
  margin-bottom: 4px;
  font-size: 20px;
  color: var(--who);
}
.msg.own .who {
  text-align: right;
}
.bubble {
  padding: 9px 13px;
  font-size: 17px;
  line-height: 1.4;
  background: #fff;
  border: 2px solid var(--ink);
  border-radius: 16px 20px 18px 3px;
  box-shadow: 3px 3px 0 rgba(28, 45, 90, 0.14);
}
.msg.own .bubble {
  background: #dcecff;
  border-color: #2b4a8f;
  border-radius: 20px 16px 3px 18px;
}

.sticky-note {
  padding: 18px 22px;
  color: #3d3a22;
  background: var(--note);
  box-shadow: 2px 5px 12px rgba(60, 50, 0, 0.18);
}
.steps {
  display: grid;
  gap: 36px;
  margin-top: 38px;
  counter-reset: step;
}
.steps li {
  position: relative;
  padding-top: 32px;
  counter-increment: step;
  transform: rotate(-0.8deg);
}
.steps li:nth-child(even) {
  transform: rotate(0.7deg);
}
.steps li::before {
  position: absolute;
  top: -18px;
  left: 18px;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  font-family: 'Caveat', cursive;
  font-size: 26px;
  font-weight: 700;
  color: #c0262d;
  content: counter(step);
  background: #fff;
  border: 2px solid var(--ink);
  border-radius: 48% 52% 46% 54%;
}
h3 {
  margin-bottom: 6px;
  font-size: 28px;
  color: var(--ink);
}

details {
  padding: 12px 18px;
  margin-bottom: 14px;
  background: #fff;
  border: 2px solid var(--ink);
  border-radius: 16px 20px 18px 14px;
  box-shadow: 3px 3px 0 rgba(28, 45, 90, 0.12);
}
summary {
  position: relative;
  padding-right: 32px;
  font-size: 19px;
  list-style: none;
  cursor: pointer;
}
summary::-webkit-details-marker {
  display: none;
}
summary::after {
  position: absolute;
  top: 50%;
  right: 4px;
  width: 10px;
  height: 10px;
  content: '';
  border: solid var(--ink);
  border-width: 0 3px 3px 0;
  transform: translateY(-75%) rotate(45deg);
}
details[open] summary::after {
  transform: translateY(-25%) rotate(225deg);
}
details p {
  margin-top: 8px;
  color: var(--ink-soft);
}

.final .sticky-note {
  padding: 28px 20px;
  text-align: center;
  transform: rotate(-1deg);
}
.final h2 {
  margin-bottom: 18px;
  color: var(--ink);
}
.btn {
  display: inline-block;
  padding: 12px 26px;
  font-size: 20px;
  color: #fff;
  background: var(--ink);
  border-radius: 18px 22px 16px 20px;
  box-shadow: 4px 4px 0 rgba(28, 45, 90, 0.22);
}
.back:active,
.btn:active {
  transform: translate(1px, 1px);
}
</style>
