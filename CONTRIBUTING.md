# 贡献指南

感谢你愿意改这个项目。它是一个“判断工具”，不是通用聊天产品；改动前请先理解下面三条边界。

## 三条边界

1. **不替用户做决定**：输出结构、条件、反证、最小行动，不输出“你应该选 X”。
2. **能确定的都不交给模型**：日期、天数、张力对、契约校验、限流都用代码。
3. **提示词只在服务端**：不要在客户端组件里 import `lib/server/prompts.ts`，不要把提示词展示到界面，也不要加“提示词编辑器”。

## 开发

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run build
```

Node 20.9+（推荐 22）。

## 提交前

- [ ] `npm run typecheck` 通过
- [ ] `npm test` 通过（新增逻辑请补测试）
- [ ] `npm run build` 通过
- [ ] 没有把 Key、AK/SK、真实用户数据写进代码或测试
- [ ] 没有把提示词放进前端 bundle 或 UI
- [ ] 改了日期/画像/契约逻辑时，补了对应边界用例

## 代码约定

- TypeScript strict；领域逻辑放 `lib/`，展示放 `components/`。
- 状态只通过 `Store` 的方法修改；不要在组件里直接改 `state`。
- 模型输出一律经过 `lib/parse.ts` 清洗，不要在组件里信任原始 JSON。
- 新增块类型：同时在 `lib/types.ts`、`lib/blocks.ts`、`components/JudgeView.tsx` 里加渲染。
- 新增阶段：同时更新 `lib/stages.ts`、`lib/server/prompts.ts`、`app/api/llm/route.ts`、`lib/pipeline.ts`。
- 文案用中文，短句，不用“综上所述”“总而言之”。

## Commit

建议 Conventional Commits：

```text
feat: 多接口配置与切换
fix: 日期跨年推算
docs: 补华为云部署说明
test: 补画像证据门槛用例
```

## 产品讨论

改交互前，先在 `docs/PRODUCT.md` 里写清：

- 谁在什么场景下遇到什么问题；
- 现在的行为是什么；
- 改成什么；
- 怎么验收（可观察的行为，不是“感觉更好”）。

## License

贡献即同意以 MIT 许可发布。
