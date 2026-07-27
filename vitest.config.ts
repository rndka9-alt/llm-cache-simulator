import { defineConfig } from "vitest/config";

// 독립 저장소가 상위 RisuAI의 Vitest 설정을 탐색해 상속하지 않도록 경계를 명시한다.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/__tests__/**/*.test.ts"],
  },
});
