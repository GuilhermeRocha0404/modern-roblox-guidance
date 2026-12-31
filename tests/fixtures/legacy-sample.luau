-- Legacy Roblox fixture intentionally triggering deterministic legacy-scan rules.
local RunService = game:GetService("RunService")
local PathfindingService = game:GetService("PathfindingService")
local ContextActionService = game:GetService("ContextActionService")
local MarketplaceService = game:GetService("MarketplaceService")

local start = tick()
wait(0.5)
spawn(function()
	delay(1, function() end)
end)

while wait(1) do
	break
end

for k, v in pairs({ a = 1 }) do
	local _ = k
end

local part = Instance.new("Part", workspace)
local bv = Instance.new("BodyVelocity")
bv.Parent = part

local ray = Ray.new(Vector3.zero, Vector3.new(0, -10, 0))
local _hit = workspace:FindPartOnRay(ray)
local _inRegion = workspace:FindPartsInRegion3WithWhiteList(Region3.new(Vector3.zero, Vector3.one), {})

local _oldPath = PathfindingService:FindPathAsync(Vector3.zero, Vector3.new(10, 0, 0))
local humanoid = workspace:FindFirstChildOfClass("Humanoid")
if humanoid then
	humanoid:LoadAnimation(Instance.new("Animation"))
end

RunService.RenderStepped:Connect(function() end)

local rf = Instance.new("RemoteFunction")
rf:InvokeClient(nil)

local ds = game:GetService("DataStoreService"):GetDataStore("Test")
ds:SetAsync("key", { coins = 10 })

local ProfileService = {}
ProfileService:LoadProfileAsync("k")

MarketplaceService.PromptProductPurchaseFinished:Connect(function() end)
local _legacyChat = Enum.ChatVersion.LegacyChatService
ContextActionService:BindAction("Sprint", function() end, false, Enum.KeyCode.LeftShift)

local _ok = ypcall(function()
	return elapsedTime()
end)
game:GetService("PhysicsService"):CreateCollisionGroup("OldGroup")
part.CollisionGroupId = 1
