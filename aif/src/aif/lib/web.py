import gevent.monkey as _;_.patch_all()
import os, functools, bottle
from geventwebsocket import WebSocketError, WebSocketServer
app = bottle.default_app()
@app.get('/')
@app.get('<path:path>/')
def _(path=''):
    print("DIR 111", (path, os.getenv('ROOT','./html/')))
    return static_file(path + '/index.html')
@app.get('<path:path>')
def static_file(path, root=os.getenv('ROOT','./html/')):
    bottle.response.headers['cache-control'] = 'no-store, no-cache, must-revalidate'
    if os.path.isdir('./' + path):
        print("SLASH 333", (path, root))
        return bottle.redirect(path + '/')
    print("FIL 444", (path, root))
    return bottle.static_file(path, root)
if __name__=='__main__':
    host = str(os.getenv('HOST', 'localhost'))
    port = int(os.getenv('PORT', '1215'))
    server = WebSocketServer((host, port), app)
    print(f'listenting to {host}:{port}...')
    server.serve_forever()
