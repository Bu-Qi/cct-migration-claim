# CCT 迁移领取

[打开领取页面](https://bu-qi.github.io/cct-migration-claim/)

输入钱包地址查询额度及链上领取状态。连接同一地址的钱包，切换至 QKI 主网后即可模拟并领取。交易需在钱包确认，使用 QKI 支付 Gas。

- 网络 ID 为 `20181205`。
- [领取合约](https://qkiscan.io/address/0x6Bbd6E59A884521BEEc4e9b41D1244dAFc979915)
- 页面从本仓库的 [proofs.json](./proofs.json) 读取完整的 Merkle 证明，并在浏览器中按合约的 Merkle 根验证。

静态页面可直接由 GitHub Pages 从 `main` 分支根目录发布。
