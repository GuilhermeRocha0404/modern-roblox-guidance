--!strict
-- Clean modern Luau fixture containing intentional comment and string traps to test zero false positives.
-- Never use wait(1), spawn(), delay(), tick(), BodyVelocity, Ray.new(), or :InvokeClient()!
--[[
	Multi-line comment trap:
	wait(5)
	Instance.new("Part", workspace)
	ProfileService:LoadProfileAsync("x")
	RunService.RenderStepped:Connect(function() end)
]]

local RunService = game:GetService("RunService")

local DOC_NOTICE = "Avoid wait(), tick(), SetAsync(), FindPathAsync(), LegacyChatService, and BodyVelocity in modern Roblox."
local LONG_NOTICE = [[
	pairs(tbl)
	Humanoid:LoadAnimation(anim)
	MarketplaceService.PromptProductPurchaseFinished
]]

local function updateFrame(_dt: number): ()
	local now = os.clock()
	local items = { 1, 2, 3 }
	for _, value in items do
		local _ = now + value
	end
end

local conn = RunService.PostSimulation:Connect(updateFrame)
task.delay(0.1, function()
	conn:Disconnect()
end)

return {
	doc = DOC_NOTICE,
	longDoc = LONG_NOTICE,
}
