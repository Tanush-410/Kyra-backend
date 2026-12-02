"""The Kyra backend's reader API (backend/src/routes/nfc.js), with the reader token. Standard library only."""
import json
import time
import urllib.error
import urllib.request


class BackendError(IOError):
    pass


class Backend(object):
    def __init__(self, base_url, token, timeout=5.0, opener=None):
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.timeout = timeout
        # The backend is on this machine or this network: never through a web proxy (an institute's
        # http_proxy setting would otherwise send even 127.0.0.1 there).
        self.opener = opener or urllib.request.build_opener(urllib.request.ProxyHandler({})).open

    def _call(self, path, body=None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        request = urllib.request.Request(self.base_url + "/api/v2/nfc/device/" + path, data=data, method="GET" if body is None else "POST")
        request.add_header("Authorization", "Bearer " + self.token)
        if data is not None:
            request.add_header("Content-Type", "application/json")
        try:
            response = self.opener(request, timeout=self.timeout)
        except urllib.error.HTTPError as error:
            raise BackendError("Backend answered %d for %s" % (error.code, path))
        except (urllib.error.URLError, OSError) as error:
            raise BackendError("Backend unreachable: %s" % getattr(error, "reason", error))
        with response:
            status = response.getcode()
            text = response.read().decode("utf-8")
        return status, (json.loads(text) if text else None)

    def ping(self):
        return self._call("ping")[1]

    def claim(self, tag_uid):
        """{id, url} of the visit waiting for a tag, or None when no finished visit is waiting."""
        status, body = self._call("claim", {"tagUid": tag_uid})
        return body if status == 200 else None

    def written(self, session_id, tag_uid, attempts=3):
        """The tag is written and checked. Retried: the tag is already done, the backend must hear it."""
        for attempt in range(attempts):
            try:
                return self._call("written", {"id": session_id, "tagUid": tag_uid})[1]
            except BackendError:
                if attempt == attempts - 1:
                    raise
                time.sleep(1 + attempt)

    def report(self, event, tag_uid, code=None, message=None):
        """What the reader saw ('detected', 'ignored', 'failed'), for the log on the mirror."""
        return self._call("report", {"event": event, "tagUid": tag_uid, "code": code, "message": message})[1]

    def scan(self, url, tag_uid):
        """A written tag was tapped: 'opened', 'busy', 'expired' or 'unknown'."""
        return (self._call("scan", {"url": url, "tagUid": tag_uid})[1] or {}).get("status")
