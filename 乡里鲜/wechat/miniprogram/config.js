// 仅微信开发者工具本机调试使用。AppSecret 绝不能放在小程序内。
module.exports = {
  baseURL: 'http://127.0.0.1:5189', // 容器演练改为 http://127.0.0.1:27189，虚拟机演练改为 http://127.0.0.1:29189，跨机房演练改为 http://127.0.0.1:31189，保留 mock 和 demo
  testCity: '', // 跨机房模拟可选 成都、上海、深圳，留空参考自提点位置
  mode: 'mock', // mock 本地演示，wechat 使用 wx.login
  book: 'demo'  // 正式账本 live 必须启用服务端真实登录
}

