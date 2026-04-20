import asyncio

from playwright.async_api import async_playwright


async def main():
    extension_path = '/Users/ryyota/Library/CloudStorage/GoogleDrive-tanakaryotadayo@gmail.com/マイドライブ/vscode-copilot-chat/antigravity-chrome'

    async with async_playwright() as p:
        # Launch with extension loaded
        browser_context = await p.chromium.launch_persistent_context(
            user_data_dir='/tmp/playwright-chrome-profile',
            headless=False, # Extensions only work in headful mode
            args=[
                f'--disable-extensions-except={extension_path}',
                f'--load-extension={extension_path}',
            ],
            viewport={'width': 1200, 'height': 800}
        )

        # In Playwright, the extension ID is generated based on the absolute path unless there's a key in manifest.json.
        # Since we added "key" to manifest.json, the ID will be enlgbbfbnapncookenempkdoknomgeaf
        extension_url = "chrome-extension://enlgbbfbnapncookenempkdoknomgeaf/sidepanel.html"

        page = await browser_context.new_page()
        print(f"Navigating to {extension_url}...")
        try:
            await page.goto(extension_url)
            print("Page loaded, waiting for CDP projection...")
            await page.wait_for_timeout(3000) # wait 3 seconds to let CDP streaming start

            # Take screenshot
            save_path = '/Users/ryyota/.gemini/antigravity/brain/fc92f855-d7d9-4a31-b118-43f421c1ef24/artifacts/live_ade_screen.webp'
            await page.screenshot(path=save_path, type="jpeg", quality=80)
            print(f"Screenshot saved to {save_path}")

        except Exception as e:
            print("Error connecting:", e)

        await browser_context.close()

if __name__ == '__main__':
    asyncio.run(main())
