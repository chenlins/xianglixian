// 仅微信开发者工具本机调试使用。AppSecret 绝不能放在小程序内。
module.exports = {
  baseURL: 'http://127.0.0.1:5189',
  mode: 'mock', // mock 本地演示，wechat 使用 wx.login
  book: 'demo'  // 正式账本 live 必须启用服务端真实登录
}

