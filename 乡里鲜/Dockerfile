FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production XLX_DATA=/app/data
RUN mkdir /app/data /app/backups /app/offsite-test && chown node:node /app/data /app/backups /app/offsite-test
COPY package.json ./
COPY src/ ./src/
USER node
HEALTHCHECK --interval=20s --timeout=6s --start-period=3s --retries=4 CMD node -e "Promise.all([5186,5187,5188,5189].map(p=>fetch('http://127.0.0.1:'+p+'/health').then(r=>{if(!r.ok)throw Error()}))).catch(()=>process.exit(1))"
CMD ["node","src/host.mjs"]
