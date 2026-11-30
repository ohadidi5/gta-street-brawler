using UnrealBuildTool;

public class GTAStreetBrawler : ModuleRules
{
	public GTAStreetBrawler(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

		PublicDependencyModuleNames.AddRange(new string[] {
			"Core",
			"CoreUObject",
			"Engine",
			"InputCore",
			"EnhancedInput",
			"AIModule",
			"NavigationSystem",
			"PhysicsCore",
			"Chaos",
			"MotionWarping",
			"UMG",
			"Niagara"
		});
	}
}
