(() => {
  'use strict';
  // Eligibility checks only. No SDK, entitlement, purchase or ad request.
  // A future reviewed adapter must also check its contract, store evidence,
  // user consent and visibility at presentation time. Never cache eligibility.
  // RetroPolicy.adPlacement(player.state(),currentScreen) where currentScreen
  // is 'library' only for the visible list, never a picker, dialog or loader.
  function adPlacement(state,screen) {
    return screen === 'library' && state?.phase === 'library' &&
      document.visibilityState === 'visible' && document.hasFocus() &&
      !document.querySelector('dialog[open],[aria-modal="true"]:not([hidden])');
  }
  // The adapter supplies its native store and the verified purchase origin.
  // true only allows asking that SAME store to restore, never grants access.
  function sameStoreRestore(nativeStore,purchaseOrigin) {
    return (nativeStore === 'google_play' || nativeStore === 'apple') &&
      nativeStore === purchaseOrigin;
  }
  globalThis.RetroPolicy = Object.freeze({
    commonFeaturesFree:true,adsEnabled:false,purchasesEnabled:false,
    adPlacement,sameStoreRestore
  });
})();
