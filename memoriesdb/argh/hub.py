#!/usr/bin/env python3
from gevent import monkey as _;_.patch_all()
import os, sys, json, secrets, gevent, gevent.queue
import logging
from memoriesdb.lib.logging_setup import setup_logger as _;_(__file__, level=logging.ERROR)
from gevent.fileobject import FileObject
from bottle import Bottle, request, response, redirect, static_file, app
from geventwebsocket import WebSocketServer
from geventwebsocket.websocket import (
    MSG_CLOSED, MSG_ALREADY_CLOSED, MSG_SOCKET_DEAD)
import psycopg
from memoriesdb.lib.db import get_last_conversation, get_or_create_last_conversation_locked
from memoriesdb.lib.auth import validate_session, get_auth_status, logout, login, register, get_csrf_token, verify_csrf_token
from memoriesdb.lib.config import DSN, DSN2

logger = logging.getLogger(__name__)

logger.info("MODEL %s", os.getenv('MODEL'))


def check_db_startup():
    """Quick DB connectivity check at startup."""
    dsns = [DSN, DSN2]
    last_err = None
    for idx, dsn in enumerate(dsns, start=1):
        try:
            with psycopg.connect(dsn) as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT current_database(), inet_server_addr(), inet_server_port()")
                    db_name, db_addr, db_port = cur.fetchone()
            logger.info("DB startup check OK via DSN%s: db=%s host=%s port=%s", idx, db_name, db_addr, db_port)
            return True
        except Exception as exc:
            last_err = exc
            logger.warning("DB startup check failed via DSN%s: %s", idx, exc)

    msg = (
        "Database startup check failed for all DSNs. "
        "If running manually, try: uv run --env-file=.env memoriesdb/services/hub.py"
    )
    raise RuntimeError(msg) from last_err


# This makes stdin's FD non-blocking and replaces sys.stdin with
# a wrapper that is integrated into the event loop
try:
    stdin = FileObject(sys.stdin)
except Exception:
    # If stdin can't be wrapped (e.g., pytest), use original
    stdin = sys.stdin


def add_cors_headers(headers, origin=''):
    """Add CORS headers to the response"""
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
    headers['Access-Control-Allow-Origin' ] = origin or '*'
    headers['Access-Control-Allow-Headers'] = \
        'Origin, Accept, Content-Type, X-Requested-With, X-CSRF-Token'
    headers['Access-Control-Allow-Credentials'] = 'true'
    return


def add_no_cache_headers(headers):
    """Prevent browsers and proxies from caching dynamic or mutable app responses."""
    headers['Cache-Control'] = 'no-store, no-cache, must-revalidate, max-age=0'
    headers['Pragma'] = 'no-cache'
    headers['Expires'] = '0'
    return


class Application(Bottle):

    Channel = dict()
    Sessions = dict()

    def subscribe(_, ws, channels):
        rec = (hex(id(ws)), ws)
        for name in channels:
            try:
                _.Channel[name].append(rec)
            except:
                _.Channel[name] = [rec]
    
    def unsubscribe(_, ws, channels):
        rec = (hex(id(ws)), ws)
        for name in channels:
            ch = _.Channel[name]
            ch.remove(rec)
            if not ch:
                del _.Channel[name]

    def pub_raw(_, ws, route_channel, wire_channel, raw):
        if '::' in route_channel:
            route_channel, session_id = route_channel.split('::')
        else:
            session_id = None
        channels = _.Channel.get(route_channel,[])
        sessions = _.Sessions
        for _, ws2 in channels:
            if ws == ws2:
                logger.debug("Skipping raw publish back to sender")
            elif wire_channel:
                ws2.send(wire_channel)
                ws2.send(raw)
            elif session_id:
                if sessions.get(ws2) == session_id:
                    ws2.send(raw)
                else:
                    logger.debug("Skipping raw publish to different session")
            else:
                ws2.send(raw)

    def _get_conversation_id(_, uuid):    
        # Internal services have uuid=None
        if uuid is None:
            # Internal service - no user context
            logger.info("Internal service connected without user context")
            return None
        logger.info("Websocket connected for uuid=%s", uuid)
        # Get last conversation for this user
        row = get_last_conversation(uuid)
        if not row:
            row = get_or_create_last_conversation_locked(uuid)
        logger.debug("Last conversation lookup returned %r", row)
        if not row:
            # New user with no conversations - let frontend create new convo
            conversation_id = None
            logger.info("No conversation found for uuid=%s", uuid)
            return None
        conversation_id = str(row['id'])
        logger.info("Using conversation_id=%s", conversation_id)
        return conversation_id

    def process(_, ws, uuid=None, session_id=None):
        _.Sessions[ws] = session_id
        channels = request.query.getall('c')
        conversation_id = _._get_conversation_id(uuid)
        init = dict(method='initialize',
                    params=dict(uuid = uuid,
                                conversation = conversation_id,
                                wsid = hex(id(ws)),
                                channels = channels,
                                session_id = session_id))
        ws.send(json.dumps(init))
        try:
            _.subscribe(ws, channels)
            state = 0            
            channel = None
            logger.debug("Waiting for websocket messages")
            while msg:= ws.receive():
                if   state == 0  and  msg[0] in '[{':
                    channel = json.loads(msg).get('params',{})['channel']
                    _.Q.put((ws, channel, '', msg))
                elif state == 0:
                    state = 1
                    channel = msg
                elif state == 1:
                    state = 0
                    if not channel.endswith('::'):
                        _.Q.put((ws, channel, '', msg))
                    elif session_id := _.Sessions.get(ws):
                        _.Q.put((ws, channel, channel + '::' + session_id, msg))
                    else:
                        logger.error("Missing session for channel expansion: %s", channel)
                else:
                    raise Exception('Bad state', state)
        finally:
            _.unsubscribe(ws, channels)
        logger.info("Websocket disconnected")
        return

    def run(_, host='', port=5002):
        _.Q = gevent.queue.Queue()
        def drain():
            while 1:
                _.pub_raw(*_.Q.get())        
        svr = WebSocketServer((host, port), _, log=None)
        logger.info("Starting server with gevent on http://%s:%s!", host, port)
        gevent.spawn(drain)
        svr.serve_forever()
        return

    pass


app = app.push(Application())


@app.get('/ws')
@app.get('/ws/')
def _():
    ws = request.environ.get('wsgi.websocket')
    if not ws:
        logger.error("No websocket in request environment")
        raise Exception('No websocket')
    
    # Check for internal service bypass
    internal_secret = request.headers.get('X-Internal-Secret')
    if internal_secret == os.getenv('INTERNAL_SECRET', 'dev-secret'):
        # Internal service - use system user
        logger.info("Internal service websocket connected")
        user_id = '00000000-0000-0000-0000-000000000000'
        session_token = None
        return request.app.process(ws, uuid=user_id, session_id=session_token)
    
    if session_token := request.get_cookie('session'):
        if user_id := validate_session(session_token):
            return request.app.process(ws, uuid=user_id, session_id=session_token)

    logger.warning("Invalid session token")
    # No valid session - close connection with policy violation + reason
    ws.close(code=1008, message='auth_failed')
    gevent.sleep(0.1)


@app.get('/auth/status')
def _():
    add_no_cache_headers(response.headers)
    session_token = request.get_cookie('session')
    device_id = request.get_cookie('device_id')
    return get_auth_status(session_token, device_id)


@app.post('/auth/logout')
def _():
    add_no_cache_headers(response.headers)
    session_token = request.get_cookie('session')
    result = logout(session_token)
    response.delete_cookie('session', path='/')
    return result


@app.post('/auth/login')
def _():
    add_no_cache_headers(response.headers)
    data = request.json or {}
    email = data.get('email')
    digest = data.get('digest')
    
    # Get or create device_id
    device_id = request.get_cookie('device_id')
    if not device_id:
        device_id = secrets.token_hex(16)
        response.set_cookie('device_id', device_id, path='/', httponly=True, samesite='lax')
    
    result = login(email, digest, device_id)
    
    if result.get('status') == 'ok' and 'session_token' in result:
        response.set_cookie('session', result['session_token'], path='/', httponly=True, samesite='lax')
    
    return result


@app.post('/auth/register')
def _():
    add_no_cache_headers(response.headers)
    data = request.json or {}
    email = data.get('email')
    digest = data.get('digest')
    create_convo = data.get('create_convo')
    if create_convo is None:
        create_convo = not data.get('no_create_user', False)
    result = register(email, digest)
    if result.get('status') == 'ok' and create_convo:
        get_or_create_last_conversation_locked(result['user_id'])
    return result

@app.get('/auth/<path:re:(login|register|status)\\.html>')
def _(path):
    add_no_cache_headers(response.headers)
    return redirect('/' + path)


@app.get('/')
def _():
    add_no_cache_headers(response.headers)
    return redirect('/chat.html')


@app.get('<path:path>')
def serve_file(path, root=os.getenv('ROOT','./public/')):
    add_no_cache_headers(response.headers)
    if path.endswith('/'):
        path += 'index.html'
    elif os.path.isdir(os.path.join(root, path)):
        return redirect(path + '/')
    return static_file(path, root=root)

if __name__ == '__main__':
    check_db_startup()
    app.run()
