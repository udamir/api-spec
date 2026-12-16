---
layout: page
title: Demo
---

<div class="demo-page">

# aspec lint in the browser

Runs in this page with [`@api-spec/lint/embed`](/lint/embedding).

<ClientOnly>
  <LintDemo />
</ClientOnly>

</div>

<style>
.demo-page {
  max-width: 1440px;
  margin: 0 auto;
  padding: 32px 24px 64px;
}
.demo-page h1 {
  font-size: 28px;
  font-weight: 600;
  line-height: 40px;
  margin-bottom: 8px;
}
.demo-page p {
  color: var(--vp-c-text-2);
}
.demo-page a {
  color: var(--vp-c-brand-1);
}
</style>
