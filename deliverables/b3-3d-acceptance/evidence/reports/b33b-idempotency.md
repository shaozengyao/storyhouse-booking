# B3-3b 幂等回归报告

- 生成时间：2026-12-17T01:33:04.511Z
- 链路 5 条，通过 5 条，失败 0 条

| 链路 | 端点 | 首次 | 重放 | 记录数 | 结论 | ID（首次 → 重放） | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 建单 | `POST /api/mini/orders` | 201 | 201 | 1/1 | 通过 | — | orderId=98，重放 orderId=98，记录数=1 |
| 派单 | `POST /api/store/slots/:slotId/assign` | 201 | 409 | 1/1 | 通过 | — | taskId=30，第二次 409，任务数=1 |
| 加购 | `POST /api/store/cashier/orders/:orderId/addons` | 201 | 201 | 1/1 | 通过 | 45 → 45 | addonId=45，重放 addonId=45（201），加购记录=1 |
| 退款 | `POST /api/store/refunds` | 201 | 409 | 1/1 | 通过 | 28 → - | refundId=28，重放 refundId=<未新建>（409），退款单=1 |
| 邀请 | `POST /api/store/slots/:slotId/staff-gap/invite` | 200 | 200 | 1/1 | 通过 | — | inviteId=1，重放 inviteId=1，邀请记录=1 |

