import hashlib
import hmac
import secrets
import time

import httpx
from fastapi import HTTPException


class Auth:
    def __init__(self, demo=False, url="", key=""):
        self.demo, self.url, self.key = demo, url.rstrip("/"), key
        self.secret = secrets.token_bytes(32)

    def login(self, email, password, refresh_token=None):
        if self.demo:
            if email not in ("alex@example.test", "sam@example.test") or password != "practice-local":
                raise HTTPException(401, "Invalid demo credentials")
            value = f"{email}|{int(time.time()) + 3600}"
            signature = hmac.new(self.secret, value.encode(), hashlib.sha256).hexdigest()
            return {"access_token": f"{value}|{signature}", "email": email, "refresh_token": ""}
        grant = "refresh_token" if refresh_token else "password"
        payload = (
            {"refresh_token": refresh_token} if refresh_token else {"email": email, "password": password}
        )
        result = self.request("POST", f"/auth/v1/token?grant_type={grant}", json=payload)
        return {
            "access_token": result["access_token"],
            "refresh_token": result["refresh_token"],
            "email": result["user"]["email"],
        }

    def request(self, method, path, **kwargs):
        try:
            response = httpx.request(
                method, self.url + path, headers={"apikey": self.key}, timeout=10, **kwargs
            )
            if response.status_code >= 400:
                raise HTTPException(401, "Sign-in expired or credentials invalid")
            return response.json()
        except httpx.HTTPError:
            raise HTTPException(503, "Authentication temporarily unavailable") from None

    def user(self, token):
        if not self.demo:
            return self.remote_user(token)
        try:
            email, expiry, signature = token.split("|")
            expected = hmac.new(self.secret, f"{email}|{expiry}".encode(), hashlib.sha256).hexdigest()
            if not hmac.compare_digest(expected, signature) or int(expiry) <= time.time():
                raise ValueError()
            return email
        except (ValueError, TypeError):
            raise HTTPException(401, "Sign in to continue") from None

    def remote_user(self, token):
        try:
            response = httpx.get(
                self.url + "/auth/v1/user",
                headers={"apikey": self.key, "Authorization": f"Bearer {token}"},
                timeout=10,
            )
            if response.status_code != 200:
                raise HTTPException(401, "Sign in to continue")
            return response.json()["id"]
        except httpx.HTTPError:
            raise HTTPException(503, "Authentication temporarily unavailable") from None
