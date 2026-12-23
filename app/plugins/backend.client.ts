import { BackendAuthService } from '../services/backend/BackendAuthService';
import { BackendHttpClient } from '../services/backend/BackendHttpClient';
import { defineNuxtPlugin, useRuntimeConfig } from '#app';

export default defineNuxtPlugin(() => {
  const { booksteryApiUrl, googleWebClientId } = useRuntimeConfig().public;
  BackendHttpClient.getInstance().configure(booksteryApiUrl);
  BackendAuthService.getInstance().configure(googleWebClientId);
});
