import { describe, expect, it } from 'vitest';
import { renderOfflineDiagramSvg } from '../diagram-svg';

describe('offline UML 2.5 & architecture SVG renderer', () => {
  it('renders UML 2.5 sequence diagram with database cylinder, activation bar and alt fragment', () => {
    const code = `@startuml
actor 操作员 as User
participant 订单门户 as Portal
database 订单库 as DB
User -> Portal: 1. 提交订单
activate Portal
alt 校验通过
  Portal -> DB: 2. 写入订单记录
  DB --> Portal: 3. 返回成功
else 参数异常
  Portal --> User: 3a. 提示错误
end
deactivate Portal
@enduml`;
    const svg = renderOfflineDiagramSvg('plantuml-sequence', code);
    expect(svg).toContain('<svg');
    expect(svg).toContain('操作员');
    expect(svg).toContain('订单库');
    expect(svg).toContain('alt');
    expect(svg).toContain('校验通过');
    expect(svg).toContain('参数异常');
    expect(svg).toContain('<ellipse');
  });

  it('renders UML use-case diagram with actors and ellipses', () => {
    const code = `@startuml
left to right direction
actor 运营人员 as Ops
rectangle "短信网关管理" {
  usecase "签名登记" as UC1
  usecase "签名审批" as UC2
}
Ops --> UC1
Ops --> UC2
@enduml`;
    const svg = renderOfflineDiagramSvg('plantuml', code);
    expect(svg).toContain('<svg');
    expect(svg).toContain('运营人员');
    expect(svg).toContain('签名登记');
    expect(svg).toContain('签名审批');
  });

  it('renders 4-layer architecture JSON as offline SVG', () => {
    const json = JSON.stringify({
      groups: [
        {
          title: '订单结算系统功能架构图',
          sections: [
            {
              title: '接入层',
              nodes: [{ title: '统一门户', items: ['登录认证', '单据查询'] }],
            },
            {
              title: '业务层',
              nodes: [{ title: '结算核算', items: ['清分对账', '结算凭证'] }],
            },
          ],
        },
      ],
    });
    const svg = renderOfflineDiagramSvg('architecture-json', json);
    expect(svg).toContain('<svg');
    expect(svg).toContain('订单结算系统功能架构图');
    expect(svg).toContain('结算核算');
  });
});
