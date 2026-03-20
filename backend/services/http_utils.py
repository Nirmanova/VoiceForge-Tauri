import httpx
import asyncio


async def request_with_retry(client: httpx.AsyncClient, method: str, url: str, max_retries: int = 2, **kwargs):
    last_exception = None
    resp = None

    for attempt in range(max_retries):
        try:
            resp = await getattr(client, method)(url, **kwargs)

            if resp.status_code == 429:
                wait_time = min(2 ** attempt + 1, 10)
                retry_after = resp.headers.get("retry-after")
                if retry_after and retry_after.isdigit():
                    wait_time = min(int(retry_after), 15)
                await asyncio.sleep(wait_time)
                continue

            if resp.status_code >= 500 and attempt < max_retries - 1:
                await asyncio.sleep(2 ** attempt)
                continue

            return resp

        except (httpx.TimeoutException, httpx.ConnectError, httpx.ReadError) as e:
            last_exception = e
            if attempt < max_retries - 1:
                await asyncio.sleep(2 ** attempt)
                continue
            raise

    if last_exception:
        raise last_exception
    if resp is not None:
        return resp
    raise Exception(f"All {max_retries} retries failed for {url}")
