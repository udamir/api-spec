import DefaultTheme from "vitepress/theme"
import { defineAsyncComponent } from "vue"
import type { Theme } from "vitepress"
import "./custom.css"

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    // The demo and its editor and linter load only on the page that uses it.
    app.component(
      "LintDemo",
      defineAsyncComponent(() => import("./demo/LintDemo.vue")),
    )
  },
} satisfies Theme
